import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { startTestEnv, adminClient, waitFor } from './helpers.js';

let env;
let admin;
let gh;
let cf;
let tunnelId;
const ZONE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

before(async () => {
  env = await startTestEnv();
  admin = await adminClient(env);
  gh = (await admin.post('/api/github/accounts', { username: 'demo-user', token: 'ghp_testtoken123456' })).data.account;
  cf = (await admin.post('/api/cloudflare/accounts', { token: 'cf_test_token_abcdefghijklmnop', label: 'test' })).data.connection;
  tunnelId = [...env.cloudflare.tunnels.values()].find((t) => t.name === 'home').id;
});
after(() => env.close());

const settle = (id) => waitFor(async () => {
  const s = (await admin.get(`/api/stacks/${id}`)).data.stack;
  return s.status !== 'deploying' && !s.busy && s;
}, { timeout: 60000, interval: 200 });

const containersOf = async (name) => (await admin.get('/api/docker/containers/json?all=1')).data.filter((c) => c.Labels['com.docker.compose.project'] === name);

test('editor stacks are validated, deployed with env vars and managed', async () => {
  assert.equal((await admin.post('/api/stacks', { name: 'Bad Name', source: 'editor', compose: 'services: {a: {image: x}}' })).status, 400);
  assert.equal((await admin.post('/api/stacks', { name: 'bad-yaml', source: 'editor', compose: 'services: [' })).status, 400);
  assert.equal((await admin.post('/api/stacks', { name: 'bad-env', source: 'editor', compose: 'services: {a: {image: x}}', env: [{ key: '1BAD', value: 'x' }] })).status, 400);

  const compose = 'services:\n  web:\n    image: nginx:${NGINX_TAG}\n    environment:\n      - SECRET=${SECRET}\n';
  const r = await admin.post('/api/stacks', { name: 'webapp', source: 'editor', compose, env: [{ key: 'NGINX_TAG', value: '1.27-alpine' }, { key: 'SECRET', value: 'TOP-SECRET-VALUE' }], deploy: true });
  assert.equal(r.status, 201);
  const s = await settle(r.data.stack.id);
  assert.equal(s.status, 'deployed', s.log.join('\n'));
  const [c] = await containersOf('webapp');
  assert.equal(c.Image, 'nginx:1.27-alpine', 'env vars are interpolated by compose');
  assert.equal((await admin.post('/api/stacks', { name: 'webapp', source: 'editor', compose })).status, 409);

  env.app.store.flush();
  assert.ok(!fs.readFileSync(path.join(env.app.cfg.dataDir, 'db.json'), 'utf8').includes('TOP-SECRET-VALUE'), 'stack env is encrypted at rest');
  assert.equal(s.env.find((e) => e.key === 'SECRET').value, 'TOP-SECRET-VALUE');

  assert.equal((await admin.post(`/api/stacks/${s.id}/stop`)).status, 200);
  assert.equal((await containersOf('webapp'))[0].State, 'exited');
  await admin.post(`/api/stacks/${s.id}/start`);
  assert.equal((await containersOf('webapp'))[0].State, 'running');

  const upd = await admin.put(`/api/stacks/${s.id}`, { compose: `${compose}  sidecar:\n    image: redis:7-alpine\n`, deploy: true });
  assert.equal(upd.status, 200);
  await settle(s.id);
  assert.equal((await containersOf('webapp')).length, 2);

  assert.equal((await admin.del(`/api/stacks/${s.id}`)).status, 200);
  assert.equal((await containersOf('webapp')).length, 0);
  assert.equal((await admin.get(`/api/stacks/${s.id}`)).status, 404);
});

test('a failed deployment reports the error in status and log', async () => {
  const r = await admin.post('/api/stacks', { name: 'broken', source: 'editor', compose: 'services:\n  x:\n    image: doesnotexist/image\n', deploy: true });
  const s = await settle(r.data.stack.id);
  assert.equal(s.status, 'error');
  assert.match(s.log.join('\n'), /ERROR/);
  await admin.del(`/api/stacks/${s.id}`);
});

test('git stacks from GitHub publish through a Cloudflare tunnel with DNS', async () => {
  const r = await admin.post('/api/stacks', {
    name: 'homelab',
    source: 'git',
    git: { provider: 'github', accountId: gh.id, repo: 'demo-user/homelab', branch: 'main', composePath: 'docker-compose.yml' },
    tunnel: { connectionId: cf.id, accountId: cf.accounts[0].id, tunnelId, tunnelName: 'home', zoneId: ZONE, zoneName: 'example.com', hostname: 'app.example.com', service: 'app', port: 80 },
    deploy: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const s = await settle(r.data.stack.id);
  assert.equal(s.status, 'deployed', s.log.join('\n'));
  assert.equal(s.git.commit, env.github.repos['demo-user/homelab'].branches.main);
  assert.equal(s.url, 'https://app.example.com');

  const ingress = env.cloudflare.configs.get(tunnelId).ingress;
  assert.deepEqual(ingress.find((x) => x.hostname === 'app.example.com').service, 'http://homelab-app-1:80');
  assert.equal(ingress[ingress.length - 1].service, 'http_status:404', 'catch-all rule stays last');
  assert.ok(ingress.some((x) => x.hostname === 'blog.example.com'), 'existing routes are preserved');
  const dns = env.cloudflare.dns.find((d) => d.name === 'app.example.com');
  assert.equal(dns.content, `${tunnelId}.cfargotunnel.com`);
  assert.equal(dns.proxied, true);

  const app = (await containersOf('homelab')).find((c) => c.Labels['com.docker.compose.service'] === 'app');
  assert.ok(Object.keys(app.NetworkSettings.Networks).includes('tunnel_net'), 'published service joins the tunnel network');
  assert.ok(Object.keys(app.NetworkSettings.Networks).includes('homelab_default'), 'and keeps its default network');

  // changing the hostname removes the old route + DNS record
  const upd = await admin.put(`/api/stacks/${s.id}`, { tunnel: { ...s.tunnel, hostname: 'home.example.com' }, deploy: true });
  assert.equal(upd.status, 200);
  await settle(s.id);
  const ing2 = env.cloudflare.configs.get(tunnelId).ingress;
  assert.ok(!ing2.some((x) => x.hostname === 'app.example.com'));
  assert.ok(ing2.some((x) => x.hostname === 'home.example.com'));
  assert.ok(!env.cloudflare.dns.some((d) => d.name === 'app.example.com'));
});

test('polling redeploys automatically when a new commit is pushed', async () => {
  const s = (await admin.get('/api/stacks')).data.stacks.find((x) => x.name === 'homelab');
  await admin.put(`/api/stacks/${s.id}`, { polling: { enabled: true, intervalSec: 60 } });
  const before = (await admin.get(`/api/stacks/${s.id}`)).data.stack;
  // no new commit -> no redeploy
  await env.app.svc.poller.tick(Date.now() + 120000);
  const unchanged = (await admin.get(`/api/stacks/${s.id}`)).data.stack;
  assert.equal(unchanged.lastDeployAt, before.lastDeployAt);
  assert.ok(unchanged.polling.lastCheckAt, 'the poller checked the remote branch');

  const res = await fetch(`${env.githubBase}/_mock/push/demo-user/homelab`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branch: 'main', files: { 'docker-compose.yml': 'services:\n  app:\n    image: nginx:1.27-alpine\n  worker:\n    image: node:22-alpine\n' } }) });
  const { sha } = await res.json();
  const check = await admin.post(`/api/stacks/${s.id}/check`);
  assert.equal(check.data.updateAvailable, true);

  env.app.svc.stacks.stacks.find((x) => x.id === s.id).polling.lastCheckAt = null;
  await env.app.svc.poller.tick(Date.now());
  const after = await settle(s.id);
  assert.equal(after.git.commit, sha);
  assert.notEqual(after.lastDeployAt, before.lastDeployAt);
  assert.match(after.log.join('\n'), /new commit/);
  const services = (await containersOf('homelab')).map((c) => c.Labels['com.docker.compose.service']).sort();
  assert.deepEqual(services, ['app', 'worker'], 'removed services are cleaned up (--remove-orphans)');
});

test('webhook URL triggers a redeploy and unknown tokens are rejected', async () => {
  const s = (await admin.get('/api/stacks')).data.stacks.find((x) => x.name === 'homelab');
  const upd = await admin.put(`/api/stacks/${s.id}`, { webhook: true });
  const url = upd.data.stack.webhookUrl;
  assert.match(url, /\/api\/webhooks\/stacks\/[\w-]{20,}$/);
  const hit = await fetch(url.replace(/^https?:\/\/[^/]+/, env.base), { method: 'POST' });
  assert.equal(hit.status, 202);
  const done = await settle(s.id);
  assert.match(done.log.join('\n'), /\(webhook\)/);
  assert.equal((await fetch(`${env.base}/api/webhooks/stacks/not-a-real-token`, { method: 'POST' })).status, 404);
});

test('git stack inputs reject traversal and credential-bearing URLs', async () => {
  const base = { name: 'evil', source: 'git' };
  assert.equal((await admin.post('/api/stacks', { ...base, git: { provider: 'github', accountId: gh.id, repo: 'demo-user/homelab', branch: 'main', composePath: '../../db.json' } })).status, 400);
  assert.equal((await admin.post('/api/stacks', { ...base, git: { provider: 'url', url: 'https://u:p@example.com/x.git', branch: 'main', composePath: 'a.yml' } })).status, 400);
  assert.equal((await admin.post('/api/stacks', { ...base, git: { provider: 'github', accountId: gh.id, repo: '../etc', branch: 'main', composePath: 'a.yml' } })).status, 400);
  assert.equal((await admin.post('/api/stacks', { ...base, git: { provider: 'github', accountId: gh.id, repo: 'demo-user/homelab', branch: '--upload-pack=x', composePath: 'a.yml' } })).status, 400);
});

test('users cannot use GitHub/Cloudflare connections that belong to someone else', async () => {
  await admin.post('/api/admin/users', { username: 'mallory', password: 'mallory-pass' });
  const m = env.client();
  await m.post('/api/auth/login', { username: 'mallory', password: 'mallory-pass' });
  assert.equal((await m.get('/api/github/accounts')).data.accounts.length, 0);
  assert.equal((await m.get(`/api/github/accounts/${gh.id}/repos`)).status, 403);
  assert.equal((await m.get(`/api/cloudflare/accounts/${cf.id}/tunnels?accountId=${cf.accounts[0].id}`)).status, 403);
  const r = await m.post('/api/stacks', { name: 'borrow', source: 'git', git: { provider: 'github', accountId: gh.id, repo: 'demo-user/homelab', branch: 'main', composePath: 'docker-compose.yml' } });
  assert.equal(r.status, 400);
});

test('deleting a published stack removes its containers, tunnel route and DNS record', async () => {
  const s = (await admin.get('/api/stacks')).data.stacks.find((x) => x.name === 'homelab');
  assert.equal((await admin.del(`/api/github/accounts/${gh.id}`)).status, 409, 'connections in use cannot be removed');
  assert.equal((await admin.del(`/api/stacks/${s.id}`)).status, 200);
  assert.equal((await containersOf('homelab')).length, 0);
  assert.ok(!env.cloudflare.configs.get(tunnelId).ingress.some((x) => x.hostname === 'home.example.com'));
  assert.ok(!env.cloudflare.dns.some((d) => d.name === 'home.example.com'));
  assert.equal((await admin.del(`/api/github/accounts/${gh.id}`)).status, 200);
});

test('compose projects deployed outside DockElement can be imported, managed and released', async () => {
  const listed = (await admin.get('/api/stacks/discovered')).data.projects;
  const blog = listed.find((p) => p.name === 'blog');
  assert.ok(blog && blog.importable, 'unmanaged project is listed as importable');
  assert.deepEqual(blog.services, ['db', 'web']);
  assert.equal(blog.configFiles, '/srv/blog/docker-compose.yml');

  const preview = (await admin.get('/api/stacks/discovered/blog')).data;
  const doc = YAML.parse(preview.compose);
  assert.deepEqual(doc.services.web.ports, ['8081:80']);
  assert.deepEqual(doc.services.web.volumes, ['/srv/blog/html:/usr/share/nginx/html:ro'], 'bind mounts keep absolute host paths and read-only flag');
  assert.deepEqual(doc.services.web.environment, { NGINX_HOST: 'blog.local' }, 'image defaults such as PATH are dropped');
  assert.deepEqual(doc.services.web.depends_on, ['db']);
  assert.deepEqual(doc.services.web.networks, ['default', 'tunnel_net']);
  assert.equal(doc.services.db.environment.POSTGRES_PASSWORD, 's3cr$$t', '$ is escaped so compose does not interpolate it');
  assert.deepEqual(doc.volumes.pgdata, { external: true, name: 'pgdata' }, 'existing data volumes are reused, never recreated');
  assert.deepEqual(doc.networks.tunnel_net, { external: true, name: 'tunnel_net' });
  assert.equal((await admin.get('/api/stacks/discovered/nope')).status, 404);

  const web = (await containersOf('blog')).find((c) => c.Names[0] === '/blog-web-1');
  env.app.cfg.selfContainerId = web.Id;
  try {
    assert.equal((await admin.get('/api/stacks/discovered')).data.projects.find((p) => p.name === 'blog').importable, false, "DockElement's own project is not importable");
    assert.equal((await admin.post('/api/stacks/import', { project: 'blog', compose: preview.compose })).status, 400);
  } finally {
    env.app.cfg.selfContainerId = undefined;
  }

  const before = (await containersOf('blog')).map((c) => c.Id).sort();
  const r = await admin.post('/api/stacks/import', { project: 'blog', compose: preview.compose });
  assert.equal(r.status, 201);
  assert.equal(r.data.stack.status, 'deployed');
  assert.equal(r.data.stack.source, 'editor');
  assert.deepEqual((await containersOf('blog')).map((c) => c.Id).sort(), before, 'import leaves the running containers untouched');
  assert.ok(!(await admin.get('/api/stacks/discovered')).data.projects.some((p) => p.name === 'blog'));
  assert.equal((await admin.post('/api/stacks/import', { project: 'blog', compose: preview.compose })).status, 404, 'cannot import twice');

  const id = r.data.stack.id;
  assert.equal((await admin.post(`/api/stacks/${id}/stop`)).status, 200);
  assert.ok((await containersOf('blog')).every((c) => c.State === 'exited'), 'adopted containers are controlled by the stack');
  assert.equal((await admin.post(`/api/stacks/${id}/start`)).status, 200);
  assert.ok((await containersOf('blog')).every((c) => c.State === 'running'));

  assert.equal((await admin.post(`/api/stacks/${id}/release`)).status, 200);
  assert.equal((await admin.get(`/api/stacks/${id}`)).status, 404);
  assert.deepEqual((await containersOf('blog')).map((c) => c.Id).sort(), before, 'releasing keeps the containers');
  assert.ok((await admin.get('/api/stacks/discovered')).data.projects.some((p) => p.name === 'blog'), 'released project is unmanaged again');
});
