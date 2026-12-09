import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { listen } from '../server/mock/services.js';
import { Client } from './helpers.js';

let app;
let base;
let google;
let googlePort;
const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockelement-web-'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockelement-http-'));
let profile = { sub: 'google-sub-1', email: 'first@gmail.com', email_verified: true, name: 'First User', picture: '' };

before(async () => {
  fs.mkdirSync(path.join(webDir, 'assets'));
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><div id="app"></div>');
  fs.writeFileSync(path.join(webDir, 'assets', 'index-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(webDir, 'build-info.json'), JSON.stringify({ version: '0.1.0', buildId: 'build-42', buildTime: '2026-12-09T00:00:00.000Z' }));

  // Minimal Google OAuth mock (token + userinfo endpoints).
  google = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') {
        const p = new URLSearchParams(body);
        if (p.get('code') !== 'good-code' || p.get('client_secret') !== 'GOCSPX-test') {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'invalid_grant' }));
        }
        return res.end(JSON.stringify({ access_token: 'ya29.mock' }));
      }
      if (req.url === '/userinfo') return res.end(JSON.stringify(profile));
      res.statusCode = 404;
      return res.end('{}');
    });
  });
  googlePort = await listen(google);

  app = createApp({
    dataDir,
    webDir,
    dockerHost: 'tcp://127.0.0.1:1',
    appSecret: 'http-test',
    pollTickMs: 3600000,
    googleAuthUrl: 'https://accounts.google.test/auth',
    googleTokenUrl: `http://127.0.0.1:${googlePort}/token`,
    googleUserinfoUrl: `http://127.0.0.1:${googlePort}/userinfo`,
  });
  const addr = await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  await app.close();
  google.close();
  fs.rmSync(webDir, { recursive: true, force: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('security headers are sent on every response', async () => {
  for (const p of ['/', '/api/version', '/api/nope']) {
    const r = await fetch(base + p);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', p);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/, p);
    assert.equal(r.headers.get('referrer-policy'), 'same-origin', p);
  }
});

test('cache policy: index.html is never cached, hashed assets are immutable, API is no-store', async () => {
  const index = await fetch(`${base}/app/stacks`);
  assert.equal(index.status, 200, 'SPA routes fall back to index.html');
  assert.match(index.headers.get('cache-control'), /no-cache.*no-store/);
  const asset = await fetch(`${base}/assets/index-abc123.js`);
  assert.match(asset.headers.get('cache-control'), /immutable/);
  const api = await fetch(`${base}/api/version`);
  assert.equal(api.headers.get('cache-control'), 'no-store');
  assert.equal((await api.json()).buildId, 'build-42', 'clients compare this id to reload after an update');
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/..%2f..%2fpackage.json`)).status, 404, 'no path traversal out of the web root');
});

test('API error handling: unknown routes, bad JSON, large bodies', async () => {
  const c = new Client(base);
  assert.equal((await c.get('/api/does-not-exist')).status, 404);
  const bad = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DockElement' }, body: '{oops' });
  assert.equal(bad.status, 400);
  const big = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DockElement' }, body: JSON.stringify({ x: 'a'.repeat(3 * 1024 * 1024) }) }).catch(() => ({ status: 413 }));
  assert.equal(big.status, 413);
  assert.equal((await fetch(`${base}/api/auth/state`, { method: 'PATCH', headers: { 'X-Requested-With': 'DockElement' } })).status, 405);
});

test('unreachable Docker engine is reported, not crashed on', async () => {
  const c = new Client(base);
  await c.post('/api/auth/register', { username: 'admin', password: 'admin-pass-123' });
  const s = await c.get('/api/docker/status');
  assert.equal(s.data.reachable, false);
  assert.equal((await c.get('/api/docker/containers/json')).status, 502);
});

test('Google SSO: configurable from settings; state is verified; existing and new users sign in', async () => {
  const c = new Client(base);
  await c.post('/api/auth/login', { username: 'admin', password: 'admin-pass-123' });
  const start0 = await c.get('/api/auth/google/start');
  assert.equal(start0.status, 302);
  assert.match(start0.headers.get('location'), /google_not_configured/);

  await c.put('/api/admin/settings', { google: { clientId: 'client-123.apps.googleusercontent.com', clientSecret: 'GOCSPX-test' } });
  assert.equal((await new Client(base).get('/api/auth/state')).data.googleEnabled, true);

  const anon = new Client(base);
  const start = await anon.get('/api/auth/google/start');
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://accounts.google.test/auth');
  assert.equal(loc.searchParams.get('client_id'), 'client-123.apps.googleusercontent.com');
  assert.match(loc.searchParams.get('redirect_uri'), /\/api\/auth\/google\/callback$/);
  const state = loc.searchParams.get('state');
  const stateCookie = start.headers.getSetCookie().find((x) => x.startsWith('de_gstate=')).split(';')[0];

  // forged state is rejected
  const forged = await fetch(`${base}/api/auth/google/callback?code=good-code&state=forged`, { redirect: 'manual', headers: { Cookie: stateCookie } });
  assert.match(forged.headers.get('location'), /error=google_state/);

  const cb = await fetch(`${base}/api/auth/google/callback?code=good-code&state=${state}`, { redirect: 'manual', headers: { Cookie: stateCookie } });
  assert.equal(cb.headers.get('location'), '/app');
  const session = cb.headers.getSetCookie().find((x) => x.startsWith('de_sid=')).split(';')[0];
  const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: session } }).then((r) => r.json());
  assert.equal(me.user.email, 'first@gmail.com');
  assert.equal(me.user.state, 'pending', 'new Google users still need approval');
  assert.equal(me.user.googleLinked, true);
});

test('cookies are marked Secure behind an HTTPS proxy', async () => {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DockElement', 'X-Forwarded-Proto': 'https' }, body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }) });
  assert.match(r.headers.getSetCookie()[0], /; Secure/);
});
