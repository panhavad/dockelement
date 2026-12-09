import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestEnv, adminClient } from './helpers.js';

let env;
let admin;
before(async () => {
  env = await startTestEnv();
  admin = await adminClient(env);
});
after(() => env.close());

const userId = async (name) => (await admin.get('/api/admin/users')).data.users.find((u) => u.username === name).id;

test('admin can add, approve, edit, reset password for and remove users', async () => {
  const created = await admin.post('/api/admin/users', { username: 'carol', password: 'carol-pass-1', email: 'c@example.com' });
  assert.equal(created.status, 200);
  assert.equal(created.data.user.state, 'active', 'admin-created users are pre-approved');

  const carol = env.client();
  assert.equal((await carol.post('/api/auth/login', { username: 'carol', password: 'carol-pass-1' })).status, 200);
  const id = created.data.user.id;
  assert.equal((await admin.post(`/api/admin/users/${id}/password`, { password: 'reset-pass-1' })).status, 200);
  assert.equal((await carol.get('/api/auth/me')).status, 401, 'reset kills existing sessions');
  assert.equal((await env.client().post('/api/auth/login', { username: 'carol', password: 'reset-pass-1' })).status, 200);

  assert.equal((await admin.patch(`/api/admin/users/${id}`, { role: 'admin' })).data.user.role, 'admin');
  assert.equal((await admin.patch(`/api/admin/users/${id}`, { role: 'user' })).data.user.role, 'user');
  assert.equal((await admin.del(`/api/admin/users/${id}`)).status, 200);
  assert.equal((await env.client().post('/api/auth/login', { username: 'carol', password: 'reset-pass-1' })).status, 401);
});

test('pending users become active after approval', async () => {
  const u = env.client();
  await u.post('/api/auth/register', { username: 'dave', password: 'dave-pass-1' });
  assert.equal((await u.get('/api/stacks')).status, 403);
  await admin.patch(`/api/admin/users/${await userId('dave')}`, { approved: true });
  assert.equal((await u.get('/api/stacks')).status, 200);
});

test('non-admins cannot use administration endpoints', async () => {
  const u = env.client();
  await u.post('/api/auth/login', { username: 'dave', password: 'dave-pass-1' });
  for (const [m, p] of [['get', '/api/admin/users'], ['get', '/api/admin/licenses'], ['get', '/api/admin/settings'], ['get', '/api/admin/audit'], ['post', '/api/admin/users']]) {
    assert.equal((await u[m](p, m === 'post' ? {} : undefined)).status, 403, p);
  }
});

test('the last administrator cannot be removed or demoted, and admins cannot remove themselves', async () => {
  const id = (await admin.get('/api/auth/me')).data.user.id;
  assert.equal((await admin.del(`/api/admin/users/${id}`)).status, 400);
  assert.equal((await admin.patch(`/api/admin/users/${id}`, { role: 'user' })).status, 400);
  assert.equal((await admin.patch(`/api/admin/users/${id}`, { expiresAt: '2020-01-01' })).status, 400);
});

test('expired users can sign in but every feature is disabled until renewed', async () => {
  const u = env.client();
  await u.post('/api/auth/login', { username: 'dave', password: 'dave-pass-1' });
  const id = await userId('dave');
  await admin.patch(`/api/admin/users/${id}`, { expiresAt: new Date(Date.now() - 60000).toISOString() });
  const me = await u.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.state, 'expired');
  const blocked = await u.get('/api/docker/containers/json');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'ACCOUNT_EXPIRED');

  const renewed = await admin.post(`/api/admin/users/${id}/renew`, { days: 30 });
  const exp = Date.parse(renewed.data.user.expiresAt);
  assert.ok(exp > Date.now() + 29 * 86400000 && exp < Date.now() + 31 * 86400000, 'renewal starts from today when expired');
  assert.equal((await u.get('/api/stacks')).status, 200);
  assert.equal((await admin.post(`/api/admin/users/${id}/renew`, { lifetime: true })).data.user.expiresAt, null);
});

test('license keys: generate with custom duration, redeem once, revoke', async () => {
  const gen = await admin.post('/api/admin/licenses', { days: 45, count: 3, note: 'batch' });
  assert.equal(gen.status, 200);
  assert.equal(gen.data.licenses.length, 3);
  const [k1, k2, k3] = gen.data.licenses;
  assert.equal(k1.days, 45);

  const u = env.client();
  await u.post('/api/auth/register', { username: 'erin', password: 'erin-pass-1' });
  const id = await userId('erin');
  await admin.patch(`/api/admin/users/${id}`, { approved: true, expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await u.get('/api/stacks')).status, 403);

  assert.equal((await u.post('/api/account/license', { key: 'DE-AAAAA-BBBBB-CCCCC-DDDDD' })).status, 400);
  const red = await u.post('/api/account/license', { key: k1.key.toLowerCase() });
  assert.equal(red.status, 200, 'keys are case-insensitive');
  assert.equal(red.data.user.state, 'active');
  const exp = Date.parse(red.data.user.expiresAt);
  assert.ok(Math.abs(exp - (Date.now() + 45 * 86400000)) < 60000);
  assert.equal((await u.get('/api/stacks')).status, 200);

  assert.equal((await u.post('/api/account/license', { key: k1.key })).status, 400, 'single use');
  const stacked = await u.post('/api/account/license', { key: k2.key });
  assert.ok(Date.parse(stacked.data.user.expiresAt) - exp > 44 * 86400000, 'active accounts are extended from the current expiry');

  await admin.del(`/api/admin/licenses/${k3.id}`);
  assert.equal((await u.post('/api/account/license', { key: k3.key })).status, 400, 'revoked keys cannot be redeemed');
  const list = (await admin.get('/api/admin/licenses')).data.licenses;
  assert.equal(list.find((l) => l.id === k1.id).redeemedByName, 'erin');
  assert.equal(list.find((l) => l.id === k1.id).key, null, 'redeemed keys are no longer revealed');

  const lifetime = await admin.post('/api/admin/licenses', { lifetime: true });
  assert.equal((await u.post('/api/account/license', { key: lifetime.data.licenses[0].key })).data.user.expiresAt, null);
  assert.equal((await admin.post('/api/admin/licenses', { days: 0 })).status, 400);
});

test('license keys and secrets are not stored in plain text', async () => {
  const { licenses } = (await admin.post('/api/admin/licenses', { days: 10 })).data;
  await admin.put('/api/admin/settings', { google: { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'GOCSPX-super-secret' } });
  env.app.store.flush();
  const raw = fs.readFileSync(path.join(env.app.cfg.dataDir, 'db.json'), 'utf8');
  assert.ok(!raw.includes(licenses[0].key));
  assert.ok(!raw.includes('GOCSPX-super-secret'));
  const s = await admin.get('/api/admin/settings');
  assert.equal(s.data.settings.google.clientSecretSet, true);
  assert.ok(!JSON.stringify(s.data).includes('GOCSPX'), 'the client secret is write-only');
  assert.match(s.data.googleRedirectUri, /\/api\/auth\/google\/callback$/);
});

test('settings: landing page toggle and trial period for new users', async () => {
  assert.equal((await env.client().get('/api/auth/state')).data.landingEnabled, true, 'landing page is enabled by default');
  await admin.put('/api/admin/settings', { landingEnabled: false, newUserTrialDays: 7 });
  assert.equal((await env.client().get('/api/auth/state')).data.landingEnabled, false);
  const u = env.client();
  const r = await u.post('/api/auth/register', { username: 'trial-user', password: 'trial-pass-1' });
  const exp = Date.parse(r.data.user.expiresAt);
  assert.ok(Math.abs(exp - (Date.now() + 7 * 86400000)) < 60000);
  assert.equal((await admin.put('/api/admin/settings', { tunnelNetwork: 'bad name!' })).status, 400);
  await admin.put('/api/admin/settings', { landingEnabled: true, newUserTrialDays: 0 });
});

test('admin actions are recorded in the activity log', async () => {
  const audit = (await admin.get('/api/admin/audit')).data.entries;
  const actions = audit.map((e) => e.action);
  for (const a of ['user.created', 'user.removed', 'license.generated', 'license.redeemed', 'settings.updated', 'auth.register_admin']) assert.ok(actions.includes(a), a);
});
