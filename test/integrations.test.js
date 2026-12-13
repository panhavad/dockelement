import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, adminClient, waitFor } from './helpers.js';

let env;
let admin;
before(async () => {
  env = await startTestEnv();
  admin = await adminClient(env);
});
after(() => env.close());

test('GitHub accounts: token is verified, several accounts can be connected, tokens are never returned', async () => {
  assert.equal((await admin.post('/api/github/accounts', { username: 'demo-user', token: 'bad-token-value' })).status, 400);
  assert.equal((await admin.post('/api/github/accounts', { username: 'someone-else', token: 'ghp_valid_token_1' })).status, 400, 'username must match the token owner');
  const a = await admin.post('/api/github/accounts', { username: 'demo-user', token: 'ghp_valid_token_1', label: 'Work' });
  assert.equal(a.status, 200);
  assert.equal(a.data.account.login, 'demo-user');
  assert.equal((await admin.post('/api/github/accounts', { username: 'demo-user', token: 'ghp_valid_token_2' })).status, 409);
  const list = await admin.get('/api/github/accounts');
  assert.equal(list.data.accounts.length, 1);
  assert.ok(!JSON.stringify(list.data).includes('ghp_valid_token_1'));
});

test('GitHub browsing: repositories, branches, tree and file content', async () => {
  const id = (await admin.get('/api/github/accounts')).data.accounts[0].id;
  const repos = (await admin.get(`/api/github/accounts/${id}/repos`)).data.repos;
  assert.ok(repos.some((r) => r.fullName === 'demo-user/homelab' && r.private));
  const branches = (await admin.get(`/api/github/accounts/${id}/repos/demo-user/homelab/branches`)).data.branches;
  assert.deepEqual(branches.map((b) => b.name).sort(), ['dev', 'main']);
  const tree = (await admin.get(`/api/github/accounts/${id}/repos/demo-user/homelab/tree?ref=main`)).data;
  assert.ok(tree.entries.some((e) => e.path === 'apps/whoami/compose.yaml'));
  const file = (await admin.get(`/api/github/accounts/${id}/repos/demo-user/homelab/file?ref=main&path=docker-compose.yml`)).data;
  assert.match(file.content, /services:/);
  assert.equal((await admin.get(`/api/github/accounts/${id}/repos/demo-user/homelab/file?ref=main&path=../x`)).status, 400);
  assert.equal((await admin.get(`/api/github/accounts/${id}/repos/demo-user/missing/branches`)).status, 404);
});

test('Cloudflare: connect, list tunnels and zones, create and delete tunnels', async () => {
  assert.equal((await admin.post('/api/cloudflare/accounts', { token: 'invalid-token-xxxxxxxxxxxx' })).status, 400);
  const c = (await admin.post('/api/cloudflare/accounts', { token: 'cf_valid_token_abcdefghijklmnop' })).data.connection;
  assert.equal(c.accounts[0].name, 'Demo Account');
  const acc = c.accounts[0].id;
  const tunnels = (await admin.get(`/api/cloudflare/accounts/${c.id}/tunnels?accountId=${acc}`)).data.tunnels;
  assert.ok(tunnels.some((t) => t.name === 'home' && t.status === 'healthy'));
  const zones = (await admin.get(`/api/cloudflare/accounts/${c.id}/zones?accountId=${acc}`)).data.zones;
  assert.ok(zones.some((z) => z.name === 'example.com'));
  assert.equal((await admin.get(`/api/cloudflare/accounts/${c.id}/tunnels?accountId=ffffffffffffffffffffffffffffffff`)).status, 400, 'account must belong to the connection');

  const created = await admin.post(`/api/cloudflare/accounts/${c.id}/tunnels`, { accountId: acc, name: 'new-tunnel' });
  assert.equal(created.status, 200);
  assert.equal((await admin.post(`/api/cloudflare/accounts/${c.id}/tunnels`, { accountId: acc, name: 'bad name' })).status, 400);
  assert.equal((await admin.del(`/api/cloudflare/accounts/${c.id}/tunnels/${created.data.tunnel.id}?accountId=${acc}`)).status, 200);
});

test('Cloudflare: manual public hostname routes and connector container', async () => {
  const c = (await admin.get('/api/cloudflare/accounts')).data.connections[0];
  const acc = c.accounts[0].id;
  const t = [...env.cloudflare.tunnels.values()].find((x) => x.name === 'home');
  const put = await admin.put(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes`, { accountId: acc, hostname: 'grafana.example.com', service: 'http://grafana:3000', zoneId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  assert.equal(put.status, 200);
  assert.ok(put.data.routes.some((r) => r.hostname === 'grafana.example.com'));
  assert.ok(env.cloudflare.dns.some((d) => d.name === 'grafana.example.com'));
  assert.equal((await admin.put(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes`, { accountId: acc, hostname: 'x.example.com', service: 'javascript:alert(1)' })).status, 400);
  const del = await admin.del(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes?accountId=${acc}&hostname=grafana.example.com`);
  assert.ok(!del.data.routes.some((r) => r.hostname === 'grafana.example.com'));
  assert.equal(del.data.dnsRemoved, 1, 'the DNS record is removed with the hostname (zone found automatically)');
  assert.ok(!env.cloudflare.dns.some((d) => d.name === 'grafana.example.com'));

  // multi-level subdomain; a CNAME that now points to another tunnel is left alone
  await admin.put(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes`, { accountId: acc, hostname: 'a.b.example.com', service: 'http://web:80', zoneId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  await admin.put(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes`, { accountId: acc, hostname: 'moved.example.com', service: 'http://web:80', zoneId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  env.cloudflare.dns.find((d) => d.name === 'moved.example.com').content = 'other-tunnel.cfargotunnel.com';
  assert.equal((await admin.del(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes?accountId=${acc}&hostname=a.b.example.com`)).data.dnsRemoved, 1);
  assert.ok(!env.cloudflare.dns.some((d) => d.name === 'a.b.example.com'));
  assert.equal((await admin.del(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes?accountId=${acc}&hostname=moved.example.com`)).data.dnsRemoved, 0);
  assert.ok(env.cloudflare.dns.some((d) => d.name === 'moved.example.com'), 'records of other tunnels are kept');

  const conn = await admin.post(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/connector`, { accountId: acc, tunnelName: 'home' });
  assert.equal(conn.status, 200);
  const inspect = (await admin.get(`/api/docker/containers/${conn.data.containerId}/json`)).data;
  assert.equal(inspect.Config.Labels['dockelement.tunnel'], t.id);
  assert.deepEqual(inspect.Config.Cmd.slice(0, -1), ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--edge-ip-version', '4', 'run', '--token']);
  assert.ok(inspect.Config.Cmd.at(-1).length > 10, 'tunnel token passed with --token');
  assert.equal(inspect.HostConfig.RestartPolicy.Name, 'unless-stopped');
  assert.ok(Object.keys(inspect.NetworkSettings.Networks).includes('tunnel_net'));
});

test('Cloudflare: missing token permissions are detected, explained on deploy and fixed by replacing the token in place', async () => {
  const ZONE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const r = await admin.post('/api/cloudflare/accounts', { token: 'cf_readonly_token_abcdefghijkl', label: 'Read only' });
  assert.equal(r.status, 200, 'a read-only token still connects');
  const c = r.data.connection;
  const acc = c.accounts[0].id;
  assert.equal(c.permissions.ok, false);
  assert.deepEqual(Object.fromEntries(c.permissions.accounts[0].checks.map((x) => [x.key, x.ok])), { tunnelRead: true, tunnelEdit: false, zoneRead: true, dnsEdit: false });
  assert.ok(c.permissions.missing.some((m) => m.includes('Cloudflare Tunnel > Edit')));

  const t = [...env.cloudflare.tunnels.values()].find((x) => x.name === 'home');
  const route = await admin.put(`/api/cloudflare/accounts/${c.id}/tunnels/${t.id}/routes`, { accountId: acc, hostname: 'perm.example.com', service: 'http://web:80', zoneId: ZONE });
  assert.equal(route.status, 400);
  assert.match(route.data.error, /refused the API token .*permission "Account > Cloudflare Tunnel > Edit/);
  assert.match(route.data.error, /Update token/);

  const s = await admin.post('/api/stacks', {
    name: 'cfperm',
    source: 'editor',
    compose: 'services:\n  web:\n    image: nginx:1.27-alpine\n',
    tunnel: { connectionId: c.id, accountId: acc, tunnelId: t.id, tunnelName: 'home', zoneId: ZONE, zoneName: 'example.com', hostname: 'perm.example.com', service: 'web', port: 80 },
    deploy: true,
  });
  const settle = () => waitFor(async () => {
    const x = (await admin.get(`/api/stacks/${s.data.stack.id}`)).data.stack;
    return !x.busy && x.status !== 'deploying' && x;
  });
  const failed = await settle();
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /Cloudflare Tunnel > Edit/, 'the deploy error names the missing permission');
  assert.equal((await admin.del(`/api/cloudflare/accounts/${c.id}`)).status, 409, 'connection in use cannot be deleted - hence Update token');

  assert.equal((await admin.patch(`/api/cloudflare/accounts/${c.id}`, { token: 'invalid-token-xxxxxxxxxxxx' })).status, 400);
  const nodns = (await admin.patch(`/api/cloudflare/accounts/${c.id}`, { token: 'cf_nodns_token_abcdefghijklmn' })).data.connection;
  assert.deepEqual(nodns.permissions.missing, ['Zone > DNS > Edit']);
  assert.match(nodns.permissions.accounts[0].checks.find((x) => x.key === 'dnsEdit').detail, /example\.com/);

  const dnsBefore = env.cloudflare.dns.length;
  const fixed = await admin.patch(`/api/cloudflare/accounts/${c.id}`, { token: 'cf_full_token_abcdefghijklmnop' });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.data.connection.permissions.ok, true);
  assert.deepEqual(fixed.data.connection.permissions.missing, []);
  assert.equal(env.cloudflare.dns.length, dnsBefore, 'permission probes never create DNS records');
  assert.ok(!env.cloudflare.configs.has('00000000-0000-0000-0000-000000000000'), 'permission probes never write tunnel configs');
  assert.equal((await admin.post(`/api/cloudflare/accounts/${c.id}/check`)).data.connection.permissions.ok, true);
  assert.ok(!JSON.stringify((await admin.get('/api/cloudflare/accounts')).data).includes('cf_full_token'), 'tokens are never returned');

  assert.equal((await admin.post(`/api/stacks/${s.data.stack.id}/deploy`)).status, 202);
  const ok = await settle();
  assert.equal(ok.status, 'deployed', ok.log.join('\n'));
  assert.equal(env.cloudflare.configs.get(t.id).ingress.find((x) => x.hostname === 'perm.example.com').service, 'http://cfperm-web-1:80');
  assert.ok(env.cloudflare.dns.some((d) => d.name === 'perm.example.com'));
});
