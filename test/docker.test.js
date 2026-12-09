import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, adminClient, waitFor } from './helpers.js';
import { selfContainerIdFrom } from '../server/routes/docker.js';

let env;
let admin;
before(async () => {
  env = await startTestEnv();
  admin = await adminClient(env);
});
after(() => env.close());

test('own container ID is detected from the mount table, also with network_mode host', () => {
  const id = 'a'.repeat(64);
  const mountinfo = `512 480 8:1 /var/lib/docker/containers/${id}/resolv.conf /etc/resolv.conf rw - ext4 /dev/sda1 rw\n`;
  assert.equal(selfContainerIdFrom(mountinfo, 'DXP4800'), id, 'host network: hostname is the NAS name, mount table wins');
  assert.equal(selfContainerIdFrom('', '0123456789ab'), '0123456789ab', 'bridge network: hostname is the short ID');
  assert.equal(selfContainerIdFrom('', 'DXP4800'), null);
});

test('DockElement refuses to stop or remove its own container, by ID or by name', async () => {
  const web = (await admin.get('/api/docker/containers/json?all=1')).data.find((c) => c.Names[0] === '/blog-web-1');
  env.app.cfg.selfContainerId = web.Id;
  try {
    assert.equal((await admin.post('/api/docker/containers/blog-web-1/stop')).status, 400);
    assert.equal((await admin.post(`/api/docker/containers/${web.Id.slice(0, 12)}/restart`)).status, 400);
    assert.equal((await admin.del('/api/docker/containers/blog-web-1?force=true')).status, 400);
    assert.equal((await admin.post('/api/docker/containers/blog-db-1/restart')).status, 200, 'other containers are unaffected');
  } finally {
    env.app.cfg.selfContainerId = undefined;
  }
});

test('engine status and info are available to active users', async () => {
  const s = await admin.get('/api/docker/status');
  assert.equal(s.data.reachable, true);
  assert.equal((await admin.get('/api/docker/info')).data.NCPU, 8);
});

test('containers can be listed, stopped, started and inspected', async () => {
  const list = (await admin.get('/api/docker/containers/json?all=1')).data;
  const web = list.find((c) => c.Names[0] === '/blog-web-1');
  assert.ok(web);
  assert.equal((await admin.post(`/api/docker/containers/${web.Id}/stop`)).status, 200);
  assert.equal((await admin.get(`/api/docker/containers/${web.Id}/json`)).data.State.Status, 'exited');
  await admin.post(`/api/docker/containers/${web.Id}/start`);
  assert.equal((await admin.get(`/api/docker/containers/${web.Id}/json`)).data.State.Running, true);
  assert.equal((await admin.get('/api/docker/containers/does-not-exist/json')).status, 404);
});

test('container logs are demultiplexed into plain text', async () => {
  const id = (await admin.get('/api/docker/containers/json?all=1')).data[0].Id;
  const r = await admin.get(`/api/docker/containers/${id}/logs?tail=50`);
  assert.equal(r.status, 200);
  assert.match(r.data.logs, /GET \/health 200/);
  assert.ok(!r.data.logs.includes('\u0001\u0000\u0000\u0000'));
});

test('only allow-listed Docker endpoints can be reached through the proxy', async () => {
  const id = (await admin.get('/api/docker/containers/json?all=1')).data[0].Id;
  assert.equal((await admin.post(`/api/docker/containers/${id}/exec`, { Cmd: ['sh'] })).status, 403);
  assert.equal((await admin.post('/api/docker/images/create?fromImage=evil')).status, 403);
  assert.equal((await admin.post('/api/docker/containers/create', { Image: 'x', HostConfig: { Privileged: true } })).status, 403);
  assert.equal((await admin.post('/api/docker/swarm/init')).status, 403);
  assert.equal((await admin.get('/api/docker/../../etc/passwd')).status, 404);
});

test('images can be pulled as a background job and removed', async () => {
  const r = await admin.post('/api/docker/images/pull', { image: 'alpine:3.20' });
  assert.equal(r.status, 202);
  const job = await waitFor(async () => {
    const j = (await admin.get(`/api/jobs/${r.data.jobId}`)).data;
    return j.status !== 'running' && j;
  });
  assert.equal(job.status, 'done');
  const img = (await admin.get('/api/docker/images/json')).data.find((i) => i.RepoTags.includes('alpine:3.20'));
  assert.ok(img);
  assert.equal((await admin.del(`/api/docker/images/${encodeURIComponent(img.Id)}`)).status, 200);
  assert.equal((await admin.post('/api/docker/images/pull', { image: 'bad image; rm -rf /' })).status, 400);
});

test('quick-run creates and starts a container with ports, env and named volumes', async () => {
  const r = await admin.post('/api/docker/containers/run', {
    image: 'nginx:1.27-alpine',
    name: 'quick-web',
    ports: [{ host: '8088', container: '80', protocol: 'tcp' }],
    env: [{ key: 'FOO', value: 'bar' }],
    volumes: [{ source: 'uploads', target: '/data' }],
  });
  assert.equal(r.status, 200);
  const c = (await admin.get(`/api/docker/containers/${r.data.id}/json`)).data;
  assert.equal(c.State.Running, true);
  assert.ok(c.Config.Env.includes('FOO=bar'));
  assert.equal((await admin.post('/api/docker/containers/run', { image: 'nginx', volumes: [{ source: '/etc', target: '/host' }] })).status, 400, 'host bind mounts are not allowed from quick-run');
  assert.equal((await admin.del(`/api/docker/containers/${r.data.id}?force=true`)).status, 200);
});

test('networks and volumes can be created and removed', async () => {
  assert.equal((await admin.post('/api/docker/networks/create', { Name: 'test_net', Driver: 'bridge' })).status, 200);
  const net = (await admin.get('/api/docker/networks')).data.find((n) => n.Name === 'test_net');
  assert.ok(net);
  assert.equal((await admin.del(`/api/docker/networks/${net.Id}`)).status, 200);
  assert.equal((await admin.post('/api/docker/volumes/create', { Name: 'test_vol' })).status, 200);
  assert.ok((await admin.get('/api/docker/volumes')).data.Volumes.some((v) => v.Name === 'test_vol'));
  assert.equal((await admin.del('/api/docker/volumes/test_vol')).status, 200);
  assert.equal((await admin.del('/api/docker/networks/bridge')).status, 502, 'engine errors are surfaced');
});
