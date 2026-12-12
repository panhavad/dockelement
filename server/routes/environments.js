import { HttpError, badRequest, notFound } from '../lib/http.js';
import { active, admin, getSettings } from '../lib/accounts.js';
import { newId, randomToken } from '../lib/security.js';
import { cloudflareClient, validateCfId, validateHostname } from '../lib/cloudflare.js';
import { LOCAL_ENV } from '../lib/environments.js';

const NAME_RE = /^[\w .()-]{1,60}$/;
export const EDGE_SERVICE = 'http://dockelement-edge:80';

function validateUrl(url) {
  const u = String(url || '').trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw badRequest('Enter the URL where the edge agent is reachable, e.g. https://edge1.example.com');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw badRequest('The edge URL must be a plain http(s) URL without credentials or query string.');
  }
  return u;
}

export function registerEnvironmentRoutes(router, svc) {
  const { store, envs, cfg } = svc;

  const stacksOn = (id) => store.data.stacks.filter((s) => (s.envId || LOCAL_ENV) === id);
  const view = (e) => ({
    id: e.id,
    name: e.name,
    type: 'edge',
    url: e.url,
    secure: e.url.startsWith('https://'),
    mode: e.mode,
    tunnel: e.tunnel ? { hostname: e.tunnel.hostname, tunnelName: e.tunnel.tunnelName, tunnelId: e.tunnel.tunnelId, connectionId: e.tunnel.connectionId, accountId: e.tunnel.accountId } : null,
    access: !!(e.access && e.access.clientId),
    assignedTunnel: envs.tunnelOf(e.id),
    status: e.status || { online: false },
    stacks: stacksOn(e.id).length,
    createdAt: e.createdAt,
    createdBy: e.createdBy,
  });

  function setupInfo(e) {
    const key = svc.unseal(e.keyEnc);
    const token = e.tunnelTokenEnc ? svc.unseal(e.tunnelTokenEnc) : '';
    const network = getSettings(store).tunnelNetwork;
    return {
      edgeKey: key,
      tunnelToken: token,
      url: e.url,
      envFile: `EDGE_KEY=${key}\n${token ? `TUNNEL_TOKEN=${token}\n` : ''}`,
      commands: [
        'git clone <your DockElement repository> dockelement && cd dockelement',
        `docker network create ${network} 2>/dev/null || true`,
        `docker compose -f docker-compose.edge.yml${token ? ' --profile tunnel' : ''} up -d --build`,
      ],
      publishTarget: EDGE_SERVICE,
    };
  }

  const find = (id) => {
    const e = envs.find(id);
    if (!e) throw notFound('Environment not found.');
    return e;
  };

  router.get('/api/environments', active, async () => {
    const local = { id: LOCAL_ENV, name: envs.name(LOCAL_ENV), type: 'local', url: cfg.dockerHost, secure: true, assignedTunnel: envs.tunnelOf(LOCAL_ENV), status: { online: await svc.docker.ping() }, stacks: stacksOn(LOCAL_ENV).length };
    return { environments: [local, ...envs.list.map(view)] };
  });

  router.post('/api/environments', admin, async (ctx) => {
    const b = ctx.body || {};
    const name = String(b.name || '').trim();
    if (!NAME_RE.test(name)) throw badRequest('Name may contain letters, digits, spaces, ".", "-", "_" and parentheses (max 60).');
    if (name.toLowerCase() === envs.name(LOCAL_ENV).toLowerCase() || envs.list.some((e) => e.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, 'An environment with that name already exists.');
    if (b.key !== undefined && (typeof b.key !== 'string' || b.key.length < 32 || b.key.length > 200)) throw badRequest('An existing edge key must be at least 32 characters.');
    const env = {
      id: newId(),
      name,
      type: 'edge',
      mode: b.mode === 'cloudflare' ? 'cloudflare' : 'url',
      keyEnc: svc.seal(b.key || randomToken(32)),
      createdAt: new Date().toISOString(),
      createdBy: ctx.user.username,
      status: { online: false },
    };
    if (b.access && b.access.clientId) env.access = { clientId: String(b.access.clientId).slice(0, 200), clientSecretEnc: svc.seal(String(b.access.clientSecret || '')) };

    if (env.mode === 'cloudflare') {
      const c = b.cloudflare || {};
      const conn = store.data.cloudflareAccounts.find((x) => x.id === c.connectionId);
      if (!conn) throw badRequest('Select a Cloudflare connection.');
      const accountId = validateCfId(String(c.accountId || ''), 'account');
      if (!conn.accounts.some((a) => a.id === accountId)) throw badRequest('That Cloudflare account is not available on this connection.');
      const zoneId = validateCfId(String(c.zoneId || ''), 'zone');
      const hostname = validateHostname(`${String(c.subdomain || '').trim()}.${String(c.zoneName || '').trim()}`.replace(/^\./, ''));
      const api = cloudflareClient(cfg, svc.unseal(conn.tokenEnc));
      const tunnelName = `dockelement-edge-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'env'}`;
      const tunnel = await api.createTunnel(accountId, tunnelName);
      await api.upsertRoute(accountId, tunnel.id, { hostname, service: EDGE_SERVICE });
      await api.ensureDns(zoneId, hostname, tunnel.id);
      const token = await api.tunnelToken(accountId, tunnel.id);
      env.url = `https://${hostname}`;
      env.tunnel = { connectionId: conn.id, accountId, tunnelId: tunnel.id, tunnelName, hostname, zoneId };
      env.stackTunnel = { connectionId: conn.id, accountId, tunnelId: tunnel.id, tunnelName };
      env.tunnelTokenEnc = svc.seal(token);
    } else {
      env.url = validateUrl(b.url);
    }
    envs.list.push(env);
    store.audit(ctx.user.username, 'environment.created', `${name} (${env.url})`);
    ctx.status = 201;
    return { environment: view(env), setup: setupInfo(env) };
  });

  router.get('/api/environments/:id/setup', admin, (ctx) => ({ setup: setupInfo(find(ctx.params.id)) }));

  /** Assigns the Cloudflare tunnel that serves stacks on an environment (`local` included). */
  router.put('/api/environments/:id/tunnel', admin, async (ctx) => {
    const id = ctx.params.id;
    if (!envs.exists(id)) throw notFound('Environment not found.');
    const b = ctx.body || {};
    if (!b.tunnelId) {
      envs.setTunnel(id, null);
      store.audit(ctx.user.username, 'environment.tunnel_cleared', envs.name(id));
      return { assignedTunnel: null };
    }
    const conn = store.data.cloudflareAccounts.find((x) => x.id === b.connectionId);
    if (!conn) throw badRequest('Select a Cloudflare connection.');
    const accountId = validateCfId(String(b.accountId || ''), 'account');
    if (!conn.accounts.some((a) => a.id === accountId)) throw badRequest('That Cloudflare account is not available on this connection.');
    const tunnelId = validateCfId(String(b.tunnelId), 'tunnel');
    const found = (await cloudflareClient(cfg, svc.unseal(conn.tokenEnc)).tunnels(accountId)).find((t) => t.id === tunnelId);
    if (!found) throw badRequest('That tunnel does not exist in the Cloudflare account.');
    const t = envs.setTunnel(id, { connectionId: conn.id, accountId, tunnelId, tunnelName: found.name });
    store.audit(ctx.user.username, 'environment.tunnel_assigned', `${envs.name(id)}: ${found.name}`);
    return { assignedTunnel: t };
  });

  router.patch('/api/environments/:id', admin, (ctx) => {
    const e = find(ctx.params.id);
    const b = ctx.body || {};
    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (!NAME_RE.test(name)) throw badRequest('Invalid name.');
      if (envs.list.some((x) => x.id !== e.id && x.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, 'An environment with that name already exists.');
      e.name = name;
    }
    if (b.url !== undefined) e.url = validateUrl(b.url);
    if (b.access !== undefined) {
      if (!b.access || !b.access.clientId) delete e.access;
      else e.access = { clientId: String(b.access.clientId).slice(0, 200), clientSecretEnc: b.access.clientSecret ? svc.seal(String(b.access.clientSecret)) : (e.access && e.access.clientSecretEnc) || '' };
    }
    store.audit(ctx.user.username, 'environment.updated', e.name);
    return { environment: view(e) };
  });

  router.post('/api/environments/:id/rotate-key', admin, (ctx) => {
    const e = find(ctx.params.id);
    e.keyEnc = svc.seal(randomToken(32));
    e.status = { ...(e.status || {}), online: false, error: 'Key rotated - update EDGE_KEY on the edge host.' };
    store.audit(ctx.user.username, 'environment.key_rotated', e.name);
    return { environment: view(e), setup: setupInfo(e) };
  });

  router.post('/api/environments/:id/test', active, async (ctx) => {
    const e = find(ctx.params.id);
    await envs.check(e);
    return { environment: view(e) };
  });

  router.delete('/api/environments/:id', admin, async (ctx) => {
    const e = find(ctx.params.id);
    const used = stacksOn(e.id).map((s) => s.name);
    if (used.length) throw new HttpError(409, `Remove the stacks on this environment first: ${used.join(', ')}.`);
    let warning = '';
    if (ctx.query.deleteTunnel === '1' && e.tunnel) {
      try {
        const conn = store.data.cloudflareAccounts.find((x) => x.id === e.tunnel.connectionId);
        if (!conn) throw new Error('Cloudflare connection no longer exists');
        const api = cloudflareClient(cfg, svc.unseal(conn.tokenEnc));
        await api.removeRoute(e.tunnel.accountId, e.tunnel.tunnelId, e.tunnel.hostname).catch(() => {});
        await api.removeDns(e.tunnel.zoneId, e.tunnel.hostname, e.tunnel.tunnelId).catch(() => {});
        await api.deleteTunnel(e.tunnel.accountId, e.tunnel.tunnelId);
      } catch (err) {
        warning = `Environment removed, but the Cloudflare tunnel could not be deleted: ${err.message}. Stop the connector on the edge host and delete it in Cloudflare.`;
      }
    }
    envs.list.splice(envs.list.indexOf(e), 1);
    envs.clients.delete(e.id);
    store.audit(ctx.user.username, 'environment.removed', e.name);
    return { ok: true, warning };
  });
}
