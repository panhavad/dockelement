import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestEnv, adminClient, waitFor } from './helpers.js';
import { createMockDocker, listen } from '../server/mock/services.js';
import { createEdgeAgent } from '../server/edge-app.js';
import { edgeSignature } from '../server/lib/edge.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let env;
let admin;
let edgeDocker;
let agent;
let agentUrl;
let edgeId;
let edgeKey;
const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockelement-edge-'));

async function startAgent(key) {
  agent = createEdgeAgent({
    edgeKey: key,
    dataDir: agentDir,
    dockerHost: `tcp://127.0.0.1:${edgeDocker.port}`,
    dockerCli: path.join(ROOT, 'scripts', 'mock-docker-cli.mjs'),
    gitBin: path.join(ROOT, 'scripts', 'mock-git.mjs'),
    githubWeb: env.githubBase,
  });
  const a = await agent.listen(0, '127.0.0.1');
  agentUrl = `http://127.0.0.1:${a.port}`;
}

const onEdge = (c) => ({
  get: (p) => c.req('GET', p, undefined, { 'X-DockElement-Env': edgeId }),
  post: (p, b = {}) => c.req('POST', p, b, { 'X-DockElement-Env': edgeId }),
  del: (p) => c.req('DELETE', p, undefined, { 'X-DockElement-Env': edgeId }),
});

before(async () => {
  env = await startTestEnv();
  env.app.cfg.edgePollMs = 100;
  admin = await adminClient(env);
  edgeDocker = createMockDocker({ seed: 'edge', name: 'edge-host-1' });
  edgeDocker.port = await listen(edgeDocker.server);
});
after(async () => {
  if (agent) await agent.close();
  edgeDocker.server.close();
  await env.close();
  fs.rmSync(agentDir, { recursive: true, force: true });
});

test('only administrators can add environments; the local environment is always listed', async () => {
  const list = (await admin.get('/api/environments')).data.environments;
  assert.equal(list[0].id, 'local');
  assert.equal(list[0].type, 'local');
  await admin.post('/api/admin/users', { username: 'operator', password: 'operator-pass' });
  const op = env.client();
  await op.post('/api/auth/login', { username: 'operator', password: 'operator-pass' });
  assert.equal((await op.post('/api/environments', { name: 'x', url: 'https://x.example.com' })).status, 403);
  assert.equal((await op.get('/api/environments')).status, 200);
  assert.equal((await admin.post('/api/environments', { name: 'bad', url: 'ftp://x' })).status, 400);
  assert.equal((await admin.post('/api/environments', { name: 'bad', url: 'https://u:p@x.example.com' })).status, 400);
});

test('adding an edge environment returns a key and setup instructions; the agent connects', async () => {
  const r = await admin.post('/api/environments', { name: 'Edge Host 1', mode: 'url', url: 'http://127.0.0.1:9' });
  assert.equal(r.status, 201);
  edgeId = r.data.environment.id;
  edgeKey = r.data.setup.edgeKey;
  assert.ok(edgeKey.length >= 32);
  assert.match(r.data.setup.envFile, /^EDGE_KEY=/);
  assert.ok(r.data.setup.commands.some((c) => c.includes('docker-compose.edge.yml')));
  assert.equal((await admin.post('/api/environments', { name: 'edge host 1', url: 'https://a.example.com' })).status, 409);

  const offline = await admin.post(`/api/environments/${edgeId}/test`);
  assert.equal(offline.data.environment.status.online, false);

  await startAgent(edgeKey);
  await admin.patch(`/api/environments/${edgeId}`, { url: agentUrl });
  const online = await admin.post(`/api/environments/${edgeId}/test`);
  assert.equal(online.data.environment.status.online, true, online.data.environment.status.error);
  assert.equal(online.data.environment.status.dockerReachable, true);
  assert.equal(online.data.environment.status.dockerVersion, '27.3.1-mock');

  env.app.store.flush();
  assert.ok(!fs.readFileSync(path.join(env.app.cfg.dataDir, 'db.json'), 'utf8').includes(edgeKey), 'edge keys are encrypted at rest');
  assert.ok(!JSON.stringify((await admin.get('/api/environments')).data).includes(edgeKey), 'edge keys are never listed');
});

test('the edge agent rejects unsigned, forged and stale requests', async () => {
  assert.equal((await fetch(`${agentUrl}/edge/v1/ping`)).status, 200);
  assert.equal((await fetch(`${agentUrl}/edge/v1/info`)).status, 401);
  const ts = String(Date.now());
  const forged = await fetch(`${agentUrl}/edge/v1/info`, { headers: { 'X-Edge-Timestamp': ts, 'X-Edge-Signature': edgeSignature('wrong-key-wrong-key-wrong-key-wrong', ts, 'GET', '/edge/v1/info', '') } });
  assert.equal(forged.status, 401);
  const old = String(Date.now() - 10 * 60 * 1000);
  const stale = await fetch(`${agentUrl}/edge/v1/info`, { headers: { 'X-Edge-Timestamp': old, 'X-Edge-Signature': edgeSignature(edgeKey, old, 'GET', '/edge/v1/info', '') } });
  assert.equal(stale.status, 401);
  const good = await fetch(`${agentUrl}/edge/v1/info`, { headers: { 'X-Edge-Timestamp': ts, 'X-Edge-Signature': edgeSignature(edgeKey, ts, 'GET', '/edge/v1/info', '') } });
  assert.equal(good.status, 200);
  // a valid signature for one path cannot be replayed against another
  const swapped = await fetch(`${agentUrl}/edge/v1/docker/containers/json`, { headers: { 'X-Edge-Timestamp': ts, 'X-Edge-Signature': edgeSignature(edgeKey, ts, 'GET', '/edge/v1/info', '') } });
  assert.equal(swapped.status, 401);
  // even with a valid key, dangerous Docker endpoints stay blocked on the agent
  const p = '/edge/v1/docker/containers/abc/exec';
  const exec = await fetch(`${agentUrl}${p}`, { method: 'POST', headers: { 'X-Edge-Timestamp': ts, 'X-Edge-Signature': edgeSignature(edgeKey, ts, 'POST', p, '') } });
  assert.equal(exec.status, 403);
});

test('Docker resources are managed on the environment selected by the client', async () => {
  const local = (await admin.get('/api/docker/containers/json?all=1')).data.map((c) => c.Names[0]);
  const edge = onEdge(admin);
  const remote = (await edge.get('/api/docker/containers/json?all=1')).data.map((c) => c.Names[0]);
  assert.ok(local.includes('/blog-web-1') && !local.includes('/monitoring-grafana-1'));
  assert.ok(remote.includes('/monitoring-grafana-1') && !remote.includes('/blog-web-1'));
  assert.equal((await admin.get(`/api/docker/info?env=${edgeId}`)).data.Name, 'edge-host-1', '?env= works too');

  const status = await edge.get('/api/docker/status');
  assert.equal(status.data.envName, 'Edge Host 1');
  assert.equal(status.data.reachable, true);

  const grafana = (await edge.get('/api/docker/containers/json?all=1')).data.find((c) => c.Names[0] === '/monitoring-grafana-1');
  assert.equal((await edge.post(`/api/docker/containers/${grafana.Id}/stop`)).status, 200);
  assert.equal((await edge.get(`/api/docker/containers/${grafana.Id}/json`)).data.State.Status, 'exited');
  await edge.post(`/api/docker/containers/${grafana.Id}/start`);
  assert.match((await edge.get(`/api/docker/containers/${grafana.Id}/logs?tail=20`)).data.logs, /GET \/health/);
  assert.ok((await edge.get(`/api/docker/containers/${grafana.Id}/stats`)).data.memory_stats);

  const found = (await edge.get('/api/stacks/discovered')).data.projects.map((p) => p.name);
  assert.ok(found.includes('monitoring') && !found.includes('blog'), 'unmanaged projects are discovered per environment');
  const preview = (await edge.get('/api/stacks/discovered/monitoring')).data;
  assert.deepEqual(preview.services, ['grafana', 'prometheus'], 'compose is rebuilt through the edge agent');

  const pull = await edge.post('/api/docker/images/pull', { image: 'alpine:3.20' });
  await waitFor(async () => (await admin.get(`/api/jobs/${pull.data.jobId}`)).data.status === 'done');
  assert.ok((await edge.get('/api/docker/images/json')).data.some((i) => i.RepoTags.includes('alpine:3.20')));
  assert.ok(!(await admin.get('/api/docker/images/json')).data.some((i) => i.RepoTags.includes('alpine:3.20')), 'local engine untouched');

  assert.equal((await admin.req('GET', '/api/docker/containers/json', undefined, { 'X-DockElement-Env': 'nope' })).status, 404);
  assert.equal((await edge.post(`/api/docker/containers/${grafana.Id}/exec`)).status, 403);
});

test('stacks deploy on the edge host through the agent, including Git sources and tunnel publishing', async () => {
  const edge = onEdge(admin);
  const r = await edge.post('/api/stacks', { name: 'remote-web', source: 'editor', compose: 'services:\n  web:\n    image: nginx:${TAG}\n', env: [{ key: 'TAG', value: '1.27-alpine' }], deploy: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.stack.envId, edgeId);
  const s = await waitFor(async () => {
    const x = (await admin.get(`/api/stacks/${r.data.stack.id}`)).data.stack;
    return x.status !== 'deploying' && !x.busy && x;
  }, { timeout: 60000 });
  assert.equal(s.status, 'deployed', s.log.join('\n'));
  assert.match(s.log.join('\n'), /Running on edge environment "Edge Host 1"/);
  const remote = (await edge.get('/api/docker/containers/json?all=1')).data.find((c) => c.Names[0] === '/remote-web-web-1');
  assert.equal(remote.Image, 'nginx:1.27-alpine', 'secrets/env reached the agent');
  assert.ok(!(await admin.get('/api/docker/containers/json?all=1')).data.some((c) => c.Names[0] === '/remote-web-web-1'));
  assert.ok(fs.existsSync(path.join(agentDir, 'stacks', s.id, 'docker-compose.yml')), 'files live on the edge host');

  // same stack name can exist in another environment
  assert.equal((await admin.post('/api/stacks', { name: 'remote-web', source: 'editor', compose: 'services: {a: {image: nginx}}' })).status, 201);
  assert.equal((await edge.post('/api/stacks', { name: 'remote-web', source: 'editor', compose: 'services: {a: {image: nginx}}' })).status, 409);

  assert.equal((await admin.post(`/api/stacks/${s.id}/stop`)).status, 200);
  assert.equal((await edge.get(`/api/docker/containers/${remote.Id}/json`)).data.State.Status, 'exited');

  // git stack + cloudflare publishing on the edge
  const gh = (await admin.post('/api/github/accounts', { username: 'demo-user', token: 'ghp_edge_test_token' })).data.account;
  const cf = (await admin.post('/api/cloudflare/accounts', { token: 'cf_edge_test_token_abcdefghij' })).data.connection;
  const tunnelId = [...env.cloudflare.tunnels.values()].find((t) => t.name === 'home').id;
  const g = await edge.post('/api/stacks', {
    name: 'homelab',
    source: 'git',
    git: { provider: 'github', accountId: gh.id, repo: 'demo-user/homelab', branch: 'main', composePath: 'docker-compose.yml' },
    tunnel: { connectionId: cf.id, accountId: cf.accounts[0].id, tunnelId, tunnelName: 'home', zoneId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', zoneName: 'example.com', hostname: 'edge-app.example.com', service: 'app', port: 80 },
    deploy: true,
  });
  const gs = await waitFor(async () => {
    const x = (await admin.get(`/api/stacks/${g.data.stack.id}`)).data.stack;
    return x.status !== 'deploying' && !x.busy && x;
  }, { timeout: 60000 });
  assert.equal(gs.status, 'deployed', gs.log.join('\n'));
  assert.equal(gs.git.commit, env.github.repos['demo-user/homelab'].branches.main);
  assert.match(gs.compose, /services:/, 'compose text of edge git stacks is cached for the UI');
  const app = (await edge.get('/api/docker/containers/json?all=1')).data.find((c) => c.Names[0] === '/homelab-app-1');
  assert.ok(Object.keys(app.NetworkSettings.Networks).includes('tunnel_net'), 'service joined the edge host tunnel network');
  assert.equal(env.cloudflare.configs.get(tunnelId).ingress.find((x) => x.hostname === 'edge-app.example.com').service, 'http://homelab-app-1:80');

  assert.equal((await admin.del(`/api/environments/${edgeId}`)).status, 409, 'environments with stacks cannot be removed');
  for (const id of [s.id, gs.id]) assert.equal((await admin.del(`/api/stacks/${id}`)).status, 200);
  assert.ok(!fs.existsSync(path.join(agentDir, 'stacks', s.id)));
  assert.ok(!(await edge.get('/api/docker/containers/json?all=1')).data.some((c) => c.Names[0] === '/homelab-app-1'));
});

test('a cloudflared connector can be started on the edge host', async () => {
  const cf = (await admin.get('/api/cloudflare/accounts')).data.connections[0];
  const t = [...env.cloudflare.tunnels.values()].find((x) => x.name === 'staging');
  const r = await admin.post(`/api/cloudflare/accounts/${cf.id}/tunnels/${t.id}/connector`, { accountId: cf.accounts[0].id, tunnelName: 'staging', envId: edgeId });
  assert.equal(r.status, 200);
  assert.equal(r.data.envId, edgeId);
  const c = (await onEdge(admin).get(`/api/docker/containers/${r.data.containerId}/json`)).data;
  assert.equal(c.Config.Labels['dockelement.tunnel'], t.id);
});

test('GitHub and Cloudflare data and tunnel connectors are the same from every environment', async () => {
  // a connector started by hand on the local host: docker run ... cloudflared tunnel ... run --token <TOKEN>
  const home = [...env.cloudflare.tunnels.values()].find((x) => x.name === 'home');
  const token = Buffer.from(JSON.stringify({ a: env.cloudflare.accountId, t: home.id, s: 'secret' })).toString('base64');
  const dockerUrl = env.app.cfg.dockerHost.replace('tcp://', 'http://');
  const made = await fetch(`${dockerUrl}/containers/create?name=cloudflared`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ Image: 'cloudflare/cloudflared:latest', Cmd: ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--edge-ip-version', '4', 'run', '--token', token], HostConfig: { NetworkMode: 'tunnel_net' } }),
  });
  assert.equal(made.status, 201);

  const views = [];
  for (const headers of [{}, { 'X-DockElement-Env': edgeId }]) {
    const get = async (p) => (await admin.req('GET', p, undefined, headers)).data;
    views.push({ gh: await get('/api/github/accounts'), cf: await get('/api/cloudflare/accounts'), conn: await get('/api/cloudflare/connectors') });
  }
  assert.deepEqual(views[0], views[1], 'the selected environment does not change accounts, tunnels or connectors');
  const { connectors } = views[0].conn;
  const staging = [...env.cloudflare.tunnels.values()].find((x) => x.name === 'staging');
  assert.ok(connectors.some((x) => x.envId === edgeId && x.tunnelId === staging.id && x.managed), 'connector on the edge host is listed');
  assert.ok(connectors.some((x) => x.envId === 'local' && x.name === 'cloudflared' && x.tunnelId === home.id && !x.managed), 'manually started connector recognised from its token');
  assert.ok(!JSON.stringify(views[0].conn).includes(token), 'tunnel tokens are never returned');
});

test('Cloudflare one-click setup creates tunnel, hostname and DNS for a new edge agent', async () => {
  const cf = (await admin.get('/api/cloudflare/accounts')).data.connections[0];
  const r = await admin.post('/api/environments', {
    name: 'Office NAS',
    mode: 'cloudflare',
    cloudflare: { connectionId: cf.id, accountId: cf.accounts[0].id, zoneId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', zoneName: 'homelab.dev', subdomain: 'nas-edge' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.environment.url, 'https://nas-edge.homelab.dev');
  assert.ok(r.data.setup.tunnelToken);
  assert.match(r.data.setup.envFile, /TUNNEL_TOKEN=/);
  assert.ok(r.data.setup.commands.some((c) => c.includes('--profile tunnel')));
  const tunnel = env.cloudflare.tunnels.get(r.data.environment.tunnel.tunnelId);
  assert.equal(tunnel.name, 'dockelement-edge-office-nas');
  assert.equal(env.cloudflare.configs.get(tunnel.id).ingress[0].service, 'http://dockelement-edge:80');
  assert.ok(env.cloudflare.dns.some((d) => d.name === 'nas-edge.homelab.dev' && d.content === `${tunnel.id}.cfargotunnel.com`));

  const setup = await admin.get(`/api/environments/${r.data.environment.id}/setup`);
  assert.equal(setup.data.setup.edgeKey, r.data.setup.edgeKey);
  const del = await admin.del(`/api/environments/${r.data.environment.id}?deleteTunnel=1`);
  assert.equal(del.status, 200);
  assert.equal(del.data.warning, '');
  assert.ok(!env.cloudflare.tunnels.has(tunnel.id));
  assert.ok(!env.cloudflare.dns.some((d) => d.name === 'nas-edge.homelab.dev'));
});

test('key rotation and offline agents are reported clearly', async () => {
  const rot = await admin.post(`/api/environments/${edgeId}/rotate-key`);
  assert.notEqual(rot.data.setup.edgeKey, edgeKey);
  const st = await admin.post(`/api/environments/${edgeId}/test`);
  assert.equal(st.data.environment.status.online, false);
  assert.match(st.data.environment.status.error, /edge key does not match/);
  const docker = await onEdge(admin).get('/api/docker/containers/json');
  assert.equal(docker.status, 502);

  await agent.close();
  await startAgent(rot.data.setup.edgeKey);
  await admin.patch(`/api/environments/${edgeId}`, { url: agentUrl });
  assert.equal((await admin.post(`/api/environments/${edgeId}/test`)).data.environment.status.online, true);
  await agent.close();
  const down = await admin.post(`/api/environments/${edgeId}/test`);
  assert.equal(down.data.environment.status.online, false);
  assert.equal((await onEdge(admin).get('/api/docker/containers/json')).status, 502);
  agent = null;
  assert.equal((await admin.del(`/api/environments/${edgeId}`)).status, 200);
});

test('stacks created before environments existed keep working on the local environment', async () => {
  env.app.store.data.stacks.push({ id: '11111111-2222-3333-4444-555555555555', name: 'legacy', source: 'editor', compose: 'services: {a: {image: nginx}}', status: 'created', log: [], createdBy: 'admin', createdAt: new Date().toISOString() });
  const s = (await admin.get('/api/stacks')).data.stacks.find((x) => x.name === 'legacy');
  assert.equal(s.envId, 'local');
  assert.equal(s.envName, 'Local');
});
