import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, adminClient, currentTotp } from './helpers.js';
import { totpAt, totpCounter } from '../server/lib/security.js';

let env;
let admin;
before(async () => {
  env = await startTestEnv();
  admin = await adminClient(env);
});
after(() => env.close());

test('the very first registered user becomes an approved administrator', async () => {
  const me = await admin.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'admin');
  assert.equal(me.data.user.state, 'active');
  const state = await env.client().get('/api/auth/state');
  assert.equal(state.data.hasUsers, true);
  assert.equal(state.data.version, '0.1.0');
});

test('later registrations are pending: they can sign in but cannot perform any action', async () => {
  const c = env.client();
  const r = await c.post('/api/auth/register', { username: 'pending1', password: 'password-123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'user');
  assert.equal(r.data.user.state, 'pending');
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200, 'pending users can still sign in');
  for (const p of ['/api/stacks', '/api/docker/containers/json', '/api/github/accounts', '/api/cloudflare/accounts']) {
    const x = await c.get(p);
    assert.equal(x.status, 403, p);
    assert.equal(x.data.code, 'ACCOUNT_PENDING');
  }
  assert.equal((await c.post('/api/stacks', { name: 'x', source: 'editor', compose: 'services: {a: {image: x}}' })).status, 403);
  assert.equal((await c.get('/api/admin/users')).status, 403);
});

test('a second user cannot become admin through registration', async () => {
  const c = env.client();
  const r = await c.post('/api/auth/register', { username: 'sneaky', password: 'password-123', role: 'admin' });
  assert.equal(r.data.user.role, 'user');
});

test('registration validation and duplicate usernames', async () => {
  const c = env.client();
  assert.equal((await c.post('/api/auth/register', { username: 'ab', password: 'password-123' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { username: 'valid_name', password: 'short' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { username: 'ADMIN', password: 'password-123' })).status, 409);
});

test('login rejects bad credentials and unknown users with the same message', async () => {
  const c = env.client();
  const a = await c.post('/api/auth/login', { username: 'admin', password: 'nope-nope' });
  const b = await c.post('/api/auth/login', { username: 'ghost', password: 'nope-nope' });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
});

test('login is rate limited per address and username', async () => {
  const c = env.client();
  let last;
  for (let i = 0; i < 11; i++) last = await c.post('/api/auth/login', { username: 'bruteforce-target', password: `guess-${i}` });
  assert.equal(last.status, 429);
});

test('mutating requests without the anti-CSRF header are rejected', async () => {
  const res = await fetch(`${env.base}/api/auth/logout`, { method: 'POST', headers: { Cookie: admin.cookie } });
  assert.equal(res.status, 403);
  const res2 = await fetch(`${env.base}/api/stacks`, { method: 'POST', headers: { Cookie: admin.cookie, 'X-Requested-With': 'DockElement', 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(res2.status, 415);
});

test('session cookie is HttpOnly + SameSite and logout invalidates it', async () => {
  const c = env.client();
  const res = await fetch(`${env.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DockElement' }, body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }) });
  const cookie = res.headers.getSetCookie()[0];
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  c.cookie = cookie.split(';')[0];
  assert.equal((await c.get('/api/auth/me')).status, 200);
  await c.post('/api/auth/logout');
  c.cookie = cookie.split(';')[0];
  assert.equal((await c.get('/api/auth/me')).status, 401);
});

test('two-factor authentication: setup, login challenge, replay protection and recovery codes', async () => {
  const c = env.client();
  await c.post('/api/auth/register', { username: 'twofa', password: 'password-123' });
  const setup = await c.post('/api/account/totp/setup');
  assert.equal(setup.status, 200);
  assert.match(setup.data.uri, /^otpauth:\/\/totp\/DockElement(:|%3A)twofa\?secret=/);
  assert.equal((await c.post('/api/account/totp/enable', { code: '000000' })).status, 400);
  const enableCode = currentTotp(setup.data.secret);
  const enable = await c.post('/api/account/totp/enable', { code: enableCode });
  assert.equal(enable.status, 200);
  assert.equal(enable.data.recoveryCodes.length, 8);

  const fresh = env.client();
  const step1 = await fresh.post('/api/auth/login', { username: 'twofa', password: 'password-123' });
  assert.equal(step1.data.totpRequired, true);
  assert.equal(fresh.cookie, '', 'no session before the second factor');
  // The code used for enabling cannot be replayed.
  const replay = await fresh.post('/api/auth/login/totp', { ticket: step1.data.ticket, code: enableCode });
  assert.equal(replay.status, 401);
  const next = totpAt(setup.data.secret, totpCounter() + 1);
  const ok = await fresh.post('/api/auth/login/totp', { ticket: step1.data.ticket, code: next });
  assert.equal(ok.status, 200);
  assert.ok(fresh.cookie);

  const third = env.client();
  const s = await third.post('/api/auth/login', { username: 'twofa', password: 'password-123' });
  const rec = await third.post('/api/auth/login/totp', { ticket: s.data.ticket, code: enable.data.recoveryCodes[0] });
  assert.equal(rec.status, 200);
  const s2 = await env.client().post('/api/auth/login', { username: 'twofa', password: 'password-123' });
  const again = await env.client().post('/api/auth/login/totp', { ticket: s2.data.ticket, code: enable.data.recoveryCodes[0] });
  assert.equal(again.status, 401, 'recovery codes are single use');
});

test('changing the password signs out other sessions', async () => {
  const a = env.client();
  await a.post('/api/auth/register', { username: 'changer', password: 'password-123' });
  const b = env.client();
  await b.post('/api/auth/login', { username: 'changer', password: 'password-123' });
  assert.equal((await a.post('/api/account/password', { current: 'wrong-one', next: 'new-password-1' })).status, 400);
  assert.equal((await a.post('/api/account/password', { current: 'password-123', next: 'new-password-1' })).status, 200);
  assert.equal((await a.get('/api/auth/me')).status, 200, 'current session stays');
  assert.equal((await b.get('/api/auth/me')).status, 401, 'other sessions are revoked');
});

test('onboarding tour completion is stored per user', async () => {
  const c = env.client();
  const r = await c.post('/api/auth/register', { username: 'tourist', password: 'password-123' });
  assert.equal(r.data.user.tourDone, false);
  await c.post('/api/account/tour', { done: true });
  assert.equal((await c.get('/api/auth/me')).data.user.tourDone, true);
});

test('registration can be closed by the administrator', async () => {
  await admin.put('/api/admin/settings', { registrationEnabled: false });
  const r = await env.client().post('/api/auth/register', { username: 'latecomer', password: 'password-123' });
  assert.equal(r.status, 403);
  await admin.put('/api/admin/settings', { registrationEnabled: true });
});

test('require2fa locks accounts without an authenticator until they enable it', async () => {
  const u = env.client();
  await u.post('/api/auth/register', { username: 'no2fa', password: 'password-123' });
  const users = (await admin.get('/api/admin/users')).data.users;
  await admin.patch(`/api/admin/users/${users.find((x) => x.username === 'no2fa').id}`, { approved: true });
  assert.equal((await u.get('/api/stacks')).status, 200);
  await admin.put('/api/admin/settings', { require2fa: true });
  const blocked = await u.get('/api/stacks');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'ACCOUNT_TOTP_REQUIRED');
  const setup = await u.post('/api/account/totp/setup');
  await u.post('/api/account/totp/enable', { code: currentTotp(setup.data.secret) });
  assert.equal((await u.get('/api/stacks')).status, 200);
  await admin.put('/api/admin/settings', { require2fa: false });
});
