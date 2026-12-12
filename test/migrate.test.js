import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestEnv, adminClient, waitFor } from './helpers.js';
import { createMockDocker, listen } from '../server/mock/services.js';
import { createEdgeAgent } from '../server/edge-app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZONE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const COMPOSE = `services:
  app:
    image: nginx:1.27-alpine
    volumes:
      - appdata:/var/lib/app
      - ./config:/etc/app:ro
      - ./app.conf:/etc/app.conf
      - /cache
  db:
    image: postgres:16-alpine
    volumes:
      - dbdata:/var/lib/postgresql/data
volumes:
  appdata:
  dbdata:
`;

let env;
let admin;
let edgeDocker;
let agent;
let edgeId;
let cf;
let home;
let staging;
const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockelement-migrate-edge-'));

const onEdge = (c) => ({ get: (p) => c.req('GET', p, undefined, { 'X-DockElement-Env': edgeId }) });
const settle = (id) => waitFor(async () => {
  const s = (await admin.get(`/api/stacks/${id}`)).data.stack;
  return !s.busy && !['deploying', 'migrating'].includes(s.status) && s;
}, { timeout: 60000 });

async function inspectProject(docker, project) {
  const base = `http://127.0.0.1:${docker.port}`;
  const list = await (await fetch(`${base}/containers/json?all=1`)).json();
  const own = list.filter((c) => c.Labels['com.docker.compose.project'] === project);
  return Promise.all(own.map(async (c) => (await fetch(`${base}/containers/${c.Id}/json`)).json()));
}

/** Host path of the mount at `dest` in `service`. */
const mountSource = (containers, service, dest) => {
  const c = containers.find((x) => x.Config.Labels['com.docker.compose.service'] === service);
  return c.Mounts.find((m) => m.Destination === dest).Source;
};

before(async () => {
  env = await startTestEnv();
  env.app.cfg.edgePollMs = 50;
  env.app.cfg.edgeUploadChunk = 4096;
  env.docker.port = Number(new URL(env.app.cfg.dockerHost.replace('tcp://', 'http://')).port);
  admin = await adminClient(env);
  edgeDocker = createMockDocker({ seed: 'edge', name: 'edge-host-1' });
  edgeDocker.port = await listen(edgeDocker.server);
  const r = await admin.post('/api/environments', { name: 'Edge NAS', mode: 'url', url: 'http://127.0.0.1:9' });
  edgeId = r.data.environment.id;
  agent = createEdgeAgent({
    edgeKey: r.data.setup.edgeKey,
    dataDir: agentDir,
    dockerHost: `tcp://127.0.0.1:${edgeDocker.port}`,
    dockerCli: path.join(ROOT, 'scripts', 'mock-docker-cli.mjs'),
    gitBin: path.join(ROOT, 'scripts', 'mock-git.mjs'),
    githubWeb: env.githubBase,
  });
  const a = await agent.listen(0, '127.0.0.1');
  await admin.patch(`/api/environments/${edgeId}`, { url: `http://127.0.0.1:${a.port}` });
  cf = (await admin.post('/api/cloudflare/accounts', { token: 'cf_migrate_test_token_abcdefghij' })).data.connection;
  home = [...env.cloudflare.tunnels.values()].find((t) => t.name === 'home');
  staging = [...env.cloudflare.tunnels.values()].find((t) => t.name === 'staging');
});
after(async () => {
  await agent.close();
  edgeDocker.server.close();
  await env.close();
  fs.rmSync(agentDir, { recursive: true, force: true });
});

test('each environment gets its own Cloudflare tunnel; new stacks default to it', async () => {
  const set = (id, t) => admin.put(`/api/environments/${id}/tunnel`, t ? { connectionId: cf.id, accountId: cf.accounts[0].id, tunnelId: t.id } : {});
  assert.equal((await set('local', home)).data.assignedTunnel.tunnelName, 'home');
  assert.equal((await set(edgeId, staging)).data.assignedTunnel.tunnelName, 'staging');
  const list = (await admin.get('/api/environments')).data.environments;
  assert.equal(list.find((e) => e.id === 'local').assignedTunnel.tunnelId, home.id);
  assert.equal(list.find((e) => e.id === edgeId).assignedTunnel.tunnelId, staging.id);
  assert.equal((await admin.put(`/api/environments/${edgeId}/tunnel`, { connectionId: cf.id, accountId: cf.accounts[0].id, tunnelId: '11111111-1111-1111-1111-111111111111' })).status, 400, 'unknown tunnels are rejected');
  assert.equal((await admin.put('/api/environments/nope/tunnel', {})).status, 404);

  await admin.post('/api/admin/users', { username: 'viewer', password: 'viewer-pass-1' });
  const op = env.client();
  await op.post('/api/auth/login', { username: 'viewer', password: 'viewer-pass-1' });
  assert.equal((await op.put('/api/environments/local/tunnel', {})).status, 403, 'only admins assign tunnels');
});

test('a stack moves to another environment with all data verified and its tunnel route switched', async () => {
  const created = await admin.post('/api/stacks', {
    name: 'notes',
    source: 'editor',
    compose: COMPOSE,
    tunnel: { connectionId: cf.id, accountId: cf.accounts[0].id, tunnelId: home.id, tunnelName: 'home', zoneId: ZONE, zoneName: 'example.com', hostname: 'notes.example.com', service: 'app', port: 80 },
    deploy: true,
  });
  assert.equal(created.status, 201);
  const id = created.data.stack.id;
  assert.equal((await settle(id)).status, 'deployed');
  assert.equal(env.cloudflare.configs.get(home.id).ingress.find((x) => x.hostname === 'notes.example.com').service, 'http://notes-app-1:80');

  // write data into every kind of mount on the source host
  const src = await inspectProject(env.docker, 'notes');
  const big = crypto.randomBytes(20000);
  const data = {
    '/var/lib/app': { 'notes.db': big, 'attachments/a/one.txt': 'first', 'attachments/b/two.txt': 'second' },
    '/etc/app': { 'settings.yml': 'theme: dark\n' },
    '/cache': { 'warm.bin': crypto.randomBytes(3000) },
  };
  for (const [dest, files] of Object.entries(data)) {
    const root = mountSource(src, 'app', dest);
    for (const [rel, content] of Object.entries(files)) env.docker.fs.write(`${root}/${rel}`, content, { uid: 101, gid: 101, mode: 0o640 });
  }
  const pg = mountSource(src, 'db', '/var/lib/postgresql/data');
  env.docker.fs.dir(pg, { uid: 70, gid: 70, mode: 0o700 });
  env.docker.fs.write(`${pg}/PG_VERSION`, '16\n', { uid: 70, gid: 70, mode: 0o600 });
  const conf = mountSource(src, 'app', '/etc/app.conf');
  env.docker.state.files.delete(conf);
  env.docker.fs.write(conf, 'listen 80;\n', { mode: 0o600 });

  const plan = (await admin.get(`/api/stacks/${id}/migrate?target=${edgeId}`)).data.plan;
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.target.name, 'Edge NAS');
  assert.equal(plan.data.filter((d) => d.action === 'copy').length, 5);
  assert.deepEqual(plan.data.map((d) => d.kind).sort(), ['anonymous', 'bind', 'bind', 'volume', 'volume']);
  assert.equal(plan.tunnel.next.tunnelId, staging.id);
  assert.equal(plan.tunnel.source, 'assigned');

  const started = await admin.post(`/api/stacks/${id}/migrate`, { target: edgeId });
  assert.equal(started.status, 202, JSON.stringify(started.data));
  assert.equal(started.data.stack.status, 'migrating');
  const s = await settle(id);
  const log = s.log.join('\n');
  assert.equal(s.status, 'deployed', log);
  assert.equal(s.envId, edgeId);
  assert.match(log, /All data verified: 7 file\(s\)/);
  assert.match(log, /Migration finished/);

  // every byte, owner and mode arrived on the edge host
  const dst = await inspectProject(edgeDocker, 'notes');
  assert.ok(dst.every((c) => c.State.Running), 'stack runs on the target');
  for (const [dest, files] of Object.entries(data)) {
    const root = mountSource(dst, 'app', dest);
    for (const [rel, content] of Object.entries(files)) {
      const f = edgeDocker.fs.read(`${root}/${rel}`);
      assert.ok(f && Buffer.from(content).equals(f.data), `${dest}/${rel} copied`);
      assert.deepEqual([f.uid, f.gid, f.mode], [101, 101, 0o640]);
    }
  }
  assert.ok(mountSource(dst, 'app', '/etc/app').startsWith(agentDir.replace(/\\/g, '/')), 'relative binds resolve inside the stack folder on the edge host');
  const pgDst = mountSource(dst, 'db', '/var/lib/postgresql/data');
  assert.deepEqual([edgeDocker.fs.read(pgDst).uid, edgeDocker.fs.read(pgDst).mode], [70, 0o700], 'volume root ownership is preserved');
  assert.equal(edgeDocker.fs.read(`${pgDst}/PG_VERSION`).data.toString(), '16\n');
  assert.equal(edgeDocker.fs.read(mountSource(dst, 'app', '/etc/app.conf')).data.toString(), 'listen 80;\n', 'single-file bind mounts are copied');
  assert.ok(!edgeDocker.state.containers.size || ![...edgeDocker.state.containers.values()].some((c) => c.Config.Labels['dockelement.migrate']), 'helper containers are removed');

  // the hostname now goes through the edge tunnel only
  assert.equal(s.tunnel.tunnelId, staging.id);
  assert.equal(env.cloudflare.configs.get(staging.id).ingress.find((x) => x.hostname === 'notes.example.com').service, 'http://notes-app-1:80');
  assert.ok(!env.cloudflare.configs.get(home.id).ingress.some((x) => x.hostname === 'notes.example.com'), 'route removed from the previous tunnel');
  assert.equal(env.cloudflare.dns.find((d) => d.name === 'notes.example.com').content, `${staging.id}.cfargotunnel.com`);

  // source: containers gone, data kept as a backup by default
  assert.equal((await inspectProject(env.docker, 'notes')).length, 0);
  assert.ok(env.docker.state.volumes.has('notes_appdata'));

  // moving back is blocked until the old copy on the target is replaced (explicit opt-in)
  const back = (await admin.get(`/api/stacks/${id}/migrate?target=local`)).data.plan;
  assert.match(back.blockers.join('\n'), /still has volume\(s\) notes_appdata, notes_dbdata and the stack folder of "notes"/);
  assert.deepEqual(back.stale.sort(), ['notes_appdata', 'notes_dbdata']);
  assert.equal(back.staleFolder, true, 'the old stack folder (relative bind data) counts as a stale copy');
  assert.equal((await admin.post(`/api/stacks/${id}/migrate`, { target: 'local' })).status, 409);
  env.docker.fs.write(`${env.docker.state.volumes.get('notes_appdata').Mountpoint}/stale-only.txt`, 'old backup');
  const oldConfig = mountSource(src, 'app', '/etc/app');
  env.docker.fs.write(`${oldConfig}/deleted-since.yml`, 'stale');
  fs.writeFileSync(path.join(env.app.cfg.dataDir, 'stacks', id, 'leftover.txt'), 'old');
  assert.deepEqual((await admin.get(`/api/stacks/${id}/migrate?target=local&replace=1`)).data.plan.blockers, []);

  // ... then it moves back, replacing the stale copy and deleting the data left on the edge host
  assert.equal((await admin.post(`/api/stacks/${id}/migrate`, { target: 'local', removeSource: true, replaceStale: true })).status, 202);
  const home2 = await settle(id);
  assert.equal(home2.status, 'deployed', home2.log.join('\n'));
  assert.equal(home2.envId, 'local');
  const again = await inspectProject(env.docker, 'notes');
  const appRoot = mountSource(again, 'app', '/var/lib/app');
  assert.ok(big.equals(env.docker.fs.read(`${appRoot}/notes.db`).data));
  assert.equal(env.docker.fs.read(`${appRoot}/stale-only.txt`), undefined, 'the stale copy was replaced, not merged');
  assert.ok(!fs.existsSync(path.join(env.app.cfg.dataDir, 'stacks', id, 'leftover.txt')), 'the old stack folder was cleared first');
  assert.equal(env.docker.fs.read(`${oldConfig}/deleted-since.yml`), undefined, 'stale bind-mount files do not come back');
  assert.ok(env.docker.fs.read(`${mountSource(again, 'app', '/etc/app')}/settings.yml`), 'bind data restored');
  assert.ok(!edgeDocker.state.volumes.has('notes_appdata'), 'source data removed on request');
  assert.ok(!fs.existsSync(path.join(agentDir, 'stacks', id)), 'stack folder removed on the old host');
  assert.equal(env.cloudflare.dns.find((d) => d.name === 'notes.example.com').content, `${home.id}.cfargotunnel.com`);
  assert.ok(!env.cloudflare.configs.get(staging.id).ingress.some((x) => x.hostname === 'notes.example.com'));
});

test('a failed or corrupted copy rolls back and leaves the stack running on the source', async () => {
  const id = (await admin.get('/api/stacks')).data.stacks.find((x) => x.name === 'notes').id;
  for (const fault of ['fail', 'corrupt']) {
    edgeDocker.state.faults = { put: fault };
    assert.equal((await admin.post(`/api/stacks/${id}/migrate`, { target: edgeId })).status, 202);
    const s = await settle(id);
    edgeDocker.state.faults = null;
    const log = s.log.join('\n');
    assert.equal(s.status, 'error', log);
    assert.equal(s.envId, 'local');
    assert.match(s.error, fault === 'fail' ? /no space left on device/ : /Verification failed .*SHA-256 checksum differs/);
    assert.match(log, /Rolling back/);
    assert.ok((await inspectProject(env.docker, 'notes')).every((c) => c.State.Running), 'source restarted');
    assert.equal((await inspectProject(edgeDocker, 'notes')).length, 0, 'partial copy removed from the target');
    assert.ok(![...edgeDocker.state.volumes.keys()].some((v) => v.startsWith('notes_')), 'target volumes removed');
    assert.ok(!fs.existsSync(path.join(agentDir, 'stacks', id)), 'target stack folder removed, so a retry never merges into it');
    assert.equal(s.tunnel.tunnelId, home.id);
    assert.equal(env.cloudflare.dns.find((d) => d.name === 'notes.example.com').content, `${home.id}.cfargotunnel.com`);
  }

  // a broken source archive fails before the edge upload starts reading it: rolled back, server stays up
  env.docker.state.faults = { get: 'corrupt' };
  assert.equal((await admin.post(`/api/stacks/${id}/migrate`, { target: edgeId })).status, 202);
  const s = await settle(id);
  env.docker.state.faults = null;
  assert.equal(s.status, 'error');
  assert.match(s.error, /header checksum mismatch/);
  assert.equal(s.envId, 'local');
  assert.ok((await inspectProject(env.docker, 'notes')).every((c) => c.State.Running));
  assert.equal((await admin.get('/api/environments')).status, 200, 'server still running');
});

test('without a tunnel assigned to the target the user must pick one, and can remember it', async () => {
  const id = (await admin.get('/api/stacks')).data.stacks.find((x) => x.name === 'notes').id;
  await admin.put(`/api/environments/${edgeId}/tunnel`, {});
  const plan = (await admin.get(`/api/stacks/${id}/migrate?target=${edgeId}`)).data.plan;
  assert.equal(plan.tunnel.needsChoice, true);
  const r = await admin.post(`/api/stacks/${id}/migrate`, { target: edgeId });
  assert.equal(r.status, 400);
  assert.equal(r.data.needsTunnel, true);

  const ok = await admin.post(`/api/stacks/${id}/migrate`, { target: edgeId, tunnel: { connectionId: cf.id, accountId: cf.accounts[0].id, tunnelId: staging.id }, rememberTunnel: true });
  assert.equal(ok.status, 202, JSON.stringify(ok.data));
  const s = await settle(id);
  assert.equal(s.status, 'deployed', s.log.join('\n'));
  assert.equal(s.tunnel.tunnelName, 'staging');
  const envs = (await admin.get('/api/environments')).data.environments;
  assert.equal(envs.find((e) => e.id === edgeId).assignedTunnel.tunnelId, staging.id, 'manual choice remembered for the environment');
  assert.ok((await onEdge(admin).get('/api/docker/containers/json')).data.some((c) => c.Names[0] === '/notes-app-1'));
});

test('stacks without a tunnel move too, and busy or duplicate targets are refused', async () => {
  const r = await admin.post('/api/stacks', { name: 'plain', source: 'editor', compose: 'services:\n  web:\n    image: nginx:1.27-alpine\n', deploy: true });
  const id = r.data.stack.id;
  await settle(id);
  assert.equal((await admin.get(`/api/stacks/${id}/migrate?target=local`)).data.plan.blockers[0], 'The stack already runs on Local.');
  const plan = (await admin.get(`/api/stacks/${id}/migrate?target=${edgeId}`)).data.plan;
  assert.equal(plan.tunnel, null);
  assert.equal((await admin.post(`/api/stacks/${id}/migrate`, { target: edgeId })).status, 202);
  assert.equal((await admin.post(`/api/stacks/${id}/deploy`)).status, 409, 'the stack is locked while it moves');
  const s = await settle(id);
  assert.equal(s.status, 'deployed', s.log.join('\n'));
  assert.equal(s.envId, edgeId);
  const backPlan = (await admin.get(`/api/stacks/${id}/migrate?target=local`)).data.plan;
  assert.deepEqual([backPlan.stale, backPlan.staleFolder], [[], true], 'a kept stack folder alone also needs an explicit replace');
  assert.equal(backPlan.blockers.length, 1);

  const dup = await admin.post('/api/stacks', { name: 'plain', source: 'editor', compose: 'services:\n  web:\n    image: nginx:1.27-alpine\n' });
  assert.equal(dup.status, 201);
  assert.match((await admin.get(`/api/stacks/${dup.data.stack.id}/migrate?target=${edgeId}`)).data.plan.blockers.join(), /already exists on Edge NAS/);
});
