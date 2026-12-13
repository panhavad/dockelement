import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, validatePassword, base32Encode, base32Decode, totpAt, verifyTotp, generateLicenseKey, seal, unseal, RateLimiter,
} from '../server/lib/security.js';
import { demuxLogs, parseHost } from '../server/lib/docker.js';
import { buildTunnelOverride, parseCompose, safeRelativePath, serviceContainerName } from '../server/lib/stacks.js';
import { validateGitUrl, validateBranch } from '../server/lib/git.js';
import { validateHostname, connectorsOf } from '../server/lib/cloudflare.js';
import { splitImage } from '../server/routes/docker.js';
import { composeFromInspect } from '../server/lib/compose-import.js';
import crypto from 'node:crypto';

test('passwords are salted scrypt hashes that verify correctly', () => {
  const a = hashPassword('correct horse');
  const b = hashPassword('correct horse');
  assert.notEqual(a, b);
  assert.ok(verifyPassword('correct horse', a));
  assert.ok(!verifyPassword('wrong', a));
  assert.ok(!verifyPassword('x', 'garbage'));
  assert.equal(validatePassword('short'), 'Password must be at least 8 characters.');
  assert.equal(validatePassword('long-enough'), null);
});

test('TOTP matches the RFC 6238 SHA-1 test vector and blocks replays', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  // RFC 6238: T = 59s -> 94287082 (8 digits); 6-digit variant is the last 6 digits.
  assert.equal(totpAt(secret, Math.floor(59 / 30)), '287082');
  const now = 1111111109 * 1000;
  const counter = Math.floor(now / 30000);
  const code = totpAt(secret, counter);
  assert.equal(code, '081804');
  const used = verifyTotp(secret, code, -1, now);
  assert.equal(used, counter);
  assert.equal(verifyTotp(secret, code, used, now), -1, 'same code cannot be reused');
  assert.equal(verifyTotp(secret, 'abcdef', -1, now), -1);
});

test('secrets are sealed with AES-GCM and tampering is detected', () => {
  const key = crypto.randomBytes(32);
  const sealed = seal(key, 'ghp_secret');
  assert.ok(!sealed.includes('ghp_secret'));
  assert.equal(unseal(key, sealed), 'ghp_secret');
  const parts = sealed.split(':');
  parts[3] = Buffer.from('tampered').toString('base64');
  assert.throws(() => unseal(key, parts.join(':')));
  assert.equal(seal(key, ''), '');
});

test('license keys have the documented format and are unique', () => {
  const keys = new Set(Array.from({ length: 200 }, generateLicenseKey));
  assert.equal(keys.size, 200);
  for (const k of keys) assert.match(k, /^DE-[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}$/);
});

test('rate limiter blocks after the limit and resets', () => {
  const rl = new RateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(rl.hit('a'), false);
  assert.equal(rl.hit('a'), false);
  assert.equal(rl.hit('a'), true);
  rl.reset('a');
  assert.equal(rl.hit('a'), false);
});

test('docker multiplexed log frames are demuxed', () => {
  const frame = (stream, text) => {
    const p = Buffer.from(text);
    const h = Buffer.alloc(8);
    h[0] = stream;
    h.writeUInt32BE(p.length, 4);
    return Buffer.concat([h, p]);
  };
  assert.equal(demuxLogs(Buffer.concat([frame(1, 'out\n'), frame(2, 'err\n')])), 'out\nerr\n');
  assert.equal(demuxLogs(Buffer.from('plain tty output')), 'plain tty output');
});

test('docker host strings are parsed for unix, npipe and tcp', () => {
  assert.deepEqual(parseHost('unix:///var/run/docker.sock'), { socketPath: '/var/run/docker.sock' });
  assert.deepEqual(parseHost('npipe:////./pipe/docker_engine'), { socketPath: '\\\\.\\pipe\\docker_engine' });
  assert.deepEqual(parseHost('tcp://10.0.0.2:2375'), { host: '10.0.0.2', port: 2375 });
});

test('tunnel override keeps the default network and adds the external tunnel network', () => {
  const doc = parseCompose('services:\n  web:\n    image: nginx\n  api:\n    image: node\n    networks: [backend]\n  host:\n    image: x\n    network_mode: host\n');
  assert.deepEqual(buildTunnelOverride(doc, 'web', 'tunnel_net'), {
    services: { web: { networks: { default: {}, tunnel_net: {} } } },
    networks: { tunnel_net: { external: true, name: 'tunnel_net' } },
  });
  assert.deepEqual(buildTunnelOverride(doc, 'api', 'tunnel_net').services.api.networks, { tunnel_net: {} });
  assert.throws(() => buildTunnelOverride(doc, 'host', 'tunnel_net'), /network_mode/);
  assert.throws(() => buildTunnelOverride(doc, 'missing', 'tunnel_net'), /does not exist/);
  assert.equal(serviceContainerName(doc, 'proj', 'web'), 'proj-web-1');
});

test('compose validation rejects invalid documents', () => {
  assert.throws(() => parseCompose(''), /empty/);
  assert.throws(() => parseCompose('services: [1, 2]'), /services/);
  assert.throws(() => parseCompose('a: [unclosed'), /Invalid YAML/);
});

test('path, git and hostname validators block injection and traversal', () => {
  assert.equal(safeRelativePath('./deploy/compose.yml'), 'deploy/compose.yml');
  for (const bad of ['../etc/passwd', '/etc/passwd', 'a/../../b', 'C:\\x.yml']) assert.throws(() => safeRelativePath(bad));
  assert.equal(validateGitUrl('https://github.com/a/b.git'), 'https://github.com/a/b.git');
  for (const bad of ['http://github.com/a', 'https://user:pass@github.com/a', 'https://x.com/a;rm -rf', 'ext::sh -c id']) assert.throws(() => validateGitUrl(bad));
  for (const bad of ['--upload-pack=x', 'a..b', 'a b']) assert.throws(() => validateBranch(bad));
  assert.equal(validateHostname('App.Example.com'), 'app.example.com');
  for (const bad of ['example', '-a.example.com', 'a_b.example.com', 'a.example.com/x']) assert.throws(() => validateHostname(bad));
});

test('image references are split into name and tag', () => {
  assert.deepEqual(splitImage('nginx'), ['nginx', 'latest']);
  assert.deepEqual(splitImage('nginx:1.27'), ['nginx', '1.27']);
  assert.deepEqual(splitImage('registry:5000/org/app:2'), ['registry:5000/org/app', '2']);
  assert.deepEqual(splitImage('ghcr.io/org/app@sha256:abc'), ['ghcr.io/org/app', 'sha256:abc']);
});

test('compose rebuilt from inspect data keeps host networking, shared network namespaces and health dependencies', () => {
  const lbl = (svc, extra = {}) => ({ 'com.docker.compose.project': 'media', 'com.docker.compose.service': svc, ...extra });
  const vpnId = 'c'.repeat(64);
  const { compose } = composeFromInspect('media', [
    {
      Id: 'a'.repeat(64), Name: '/media-app-1', Image: 'sha256:a',
      Config: { Image: 'app:1', Env: ['PATH=/bin', 'TZ=UTC'], Labels: lbl('app'), Cmd: ['/init'] },
      HostConfig: { NetworkMode: 'host', PortBindings: { '80/tcp': [{ HostPort: '7676' }] } },
      NetworkSettings: { Networks: { host: {} } },
      Mounts: [{ Type: 'volume', Name: 'b'.repeat(64), Destination: '/cache' }, { Type: 'volume', Name: 'media_meta', Destination: '/meta' }],
    },
    { Id: vpnId, Name: '/media-vpn-1', Image: 'sha256:v', Config: { Image: 'vpn', Labels: lbl('vpn') }, HostConfig: { NetworkMode: 'media_default' }, NetworkSettings: { Networks: { media_default: {} } }, Mounts: [] },
    { Id: 'd'.repeat(64), Name: '/media-dl-1', Image: 'sha256:d', Config: { Image: 'dl', Labels: lbl('dl', { 'com.docker.compose.depends_on': 'vpn:service_healthy:false' }) }, HostConfig: { NetworkMode: `container:${vpnId}` }, NetworkSettings: { Networks: {} }, Mounts: [] },
  ], { 'sha256:a': { Config: { Env: ['PATH=/bin'], Cmd: ['/init'], Volumes: { '/cache': {} } } } });
  const doc = parseCompose(compose);
  assert.deepEqual(doc.services.app, { image: 'app:1', environment: { TZ: 'UTC' }, network_mode: 'host', volumes: ['meta:/meta'] }, 'ports are ignored with host networking; image defaults and anonymous image volumes are dropped');
  assert.deepEqual(doc.volumes, { meta: {} }, 'project volumes map back to their compose name');
  assert.equal(doc.services.dl.network_mode, 'service:vpn');
  assert.deepEqual(doc.services.dl.depends_on, { vpn: { condition: 'service_healthy' } });
  assert.equal(doc.services.vpn.networks, undefined, 'default project network is implicit');
});

test('Cloudflare tunnel connections are grouped per connector', () => {
  const conn = (client, colo, ip, at) => ({ id: crypto.randomUUID(), client_id: client, colo_name: colo, origin_ip: ip, client_version: '2026.11.1', opened_at: at });
  const list = connectorsOf([conn('a', 'NRT', '1.1.1.1', '2026-12-13T02:00:00Z'), conn('a', 'KIX', '1.1.1.1', '2026-12-13T01:00:00Z'), conn('a', 'NRT', '1.1.1.1', '2026-12-13T03:00:00Z'), conn('b', 'SIN', '2.2.2.2', '2026-12-13T04:00:00Z')]);
  assert.deepEqual(list.map((c) => [c.id, c.originIp, c.colos, c.connections, c.openedAt]), [
    ['a', '1.1.1.1', ['NRT', 'KIX'], 3, '2026-12-13T01:00:00Z'],
    ['b', '2.2.2.2', ['SIN'], 1, '2026-12-13T04:00:00Z'],
  ]);
  assert.deepEqual(connectorsOf(undefined), []);
});
