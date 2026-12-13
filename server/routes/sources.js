import { HttpError, badRequest, notFound, forbidden } from '../lib/http.js';
import { active } from '../lib/accounts.js';
import { newId } from '../lib/security.js';
import { githubClient, validateRepoName } from '../lib/github.js';
import { cloudflareClient, cloudflaredCommand, validateCfId, validateHostname } from '../lib/cloudflare.js';
import { remoteHead, validateGitUrl, validateBranch } from '../lib/git.js';
import { dockerErrorMessage } from '../lib/docker.js';
import { getSettings } from '../lib/accounts.js';
import { LOCAL_ENV } from '../lib/environments.js';

export function registerSourceRoutes(router, svc) {
  const { store, cfg } = svc;

  const owned = (list, ctx) => list.filter((a) => a.ownerId === ctx.user.id || ctx.user.role === 'admin');
  const ownerName = (id) => (store.data.users.find((u) => u.id === id) || {}).username || 'deleted user';
  const findOwned = (list, ctx, id) => {
    const a = list.find((x) => x.id === id);
    if (!a) throw notFound('Connection not found.');
    if (a.ownerId !== ctx.user.id && ctx.user.role !== 'admin') throw forbidden();
    return a;
  };

  // ---------------- GitHub ----------------
  const ghView = (a) => ({ id: a.id, label: a.label, username: a.username, login: a.login, avatarUrl: a.avatarUrl, owner: ownerName(a.ownerId), ownerId: a.ownerId, createdAt: a.createdAt });
  const gh = (ctx) => {
    const a = findOwned(store.data.githubAccounts, ctx, ctx.params.id);
    return githubClient(cfg, svc.unseal(a.tokenEnc));
  };

  router.get('/api/github/accounts', active, (ctx) => ({ accounts: owned(store.data.githubAccounts, ctx).map(ghView) }));

  router.post('/api/github/accounts', active, async (ctx) => {
    const { username, token, label } = ctx.body || {};
    if (!username || !/^[a-zA-Z0-9-]{1,39}$/.test(username)) throw badRequest('Enter a valid GitHub username.');
    if (!token || typeof token !== 'string' || token.length < 10 || token.length > 300) throw badRequest('Enter a personal access token.');
    const me = await githubClient(cfg, token.trim()).user();
    if (me.login && me.login.toLowerCase() !== username.toLowerCase()) throw badRequest(`The token belongs to "${me.login}", not "${username}".`);
    if (store.data.githubAccounts.some((a) => a.ownerId === ctx.user.id && a.login === me.login)) throw new HttpError(409, `GitHub account "${me.login}" is already connected.`);
    const acct = {
      id: newId(),
      ownerId: ctx.user.id,
      label: String(label || me.login).slice(0, 60),
      username,
      login: me.login,
      avatarUrl: me.avatar_url || '',
      tokenEnc: svc.seal(token.trim()),
      createdAt: new Date().toISOString(),
    };
    store.data.githubAccounts.push(acct);
    store.audit(ctx.user.username, 'github.connected', me.login);
    return { account: ghView(acct) };
  });

  router.delete('/api/github/accounts/:id', active, (ctx) => {
    const a = findOwned(store.data.githubAccounts, ctx, ctx.params.id);
    const used = store.data.stacks.filter((s) => s.git && s.git.accountId === a.id).map((s) => s.name);
    if (used.length) throw new HttpError(409, `This account is used by stack(s): ${used.join(', ')}.`);
    store.data.githubAccounts.splice(store.data.githubAccounts.indexOf(a), 1);
    store.audit(ctx.user.username, 'github.disconnected', a.login);
    return { ok: true };
  });

  router.get('/api/github/accounts/:id/repos', active, async (ctx) => ({ repos: await gh(ctx).repos() }));

  router.get('/api/github/accounts/:id/repos/:owner/:repo/branches', active, async (ctx) => {
    const name = validateRepoName(`${ctx.params.owner}/${ctx.params.repo}`);
    return { branches: await gh(ctx).branches(name) };
  });

  router.get('/api/github/accounts/:id/repos/:owner/:repo/tree', active, async (ctx) => {
    const name = validateRepoName(`${ctx.params.owner}/${ctx.params.repo}`);
    const ref = String(ctx.query.ref || 'HEAD');
    validateBranch(ref);
    return gh(ctx).tree(name, ref);
  });

  router.get('/api/github/accounts/:id/repos/:owner/:repo/file', active, async (ctx) => {
    const name = validateRepoName(`${ctx.params.owner}/${ctx.params.repo}`);
    const ref = String(ctx.query.ref || 'HEAD');
    validateBranch(ref);
    const p = String(ctx.query.path || '');
    if (!p || p.split('/').includes('..')) throw badRequest('Invalid path.');
    return gh(ctx).file(name, ref, p);
  });

  router.post('/api/git/check', active, async (ctx) => {
    const { url, branch } = ctx.body || {};
    try {
      validateGitUrl(url);
      validateBranch(branch || 'main');
      return { commit: await remoteHead(cfg, { url, branch: branch || 'main' }) };
    } catch (err) {
      throw badRequest(err.message);
    }
  });

  // ---------------- Cloudflare ----------------
  const cfView = (a) => ({ id: a.id, label: a.label, accounts: a.accounts, owner: ownerName(a.ownerId), ownerId: a.ownerId, createdAt: a.createdAt, updatedAt: a.updatedAt || null, permissions: a.permissions || null });
  const cf = (ctx) => {
    const a = findOwned(store.data.cloudflareAccounts, ctx, ctx.params.id);
    return { conn: a, api: cloudflareClient(cfg, svc.unseal(a.tokenEnc)) };
  };
  const accountParam = (ctx, conn) => {
    const accountId = validateCfId(String(ctx.query.accountId || (ctx.body || {}).accountId || ''), 'account');
    if (!conn.accounts.some((x) => x.id === accountId)) throw badRequest('That Cloudflare account is not available on this connection.');
    return accountId;
  };
  /** Runs the non-destructive permission probe for every account of the connection. */
  async function checkConnection(conn, api) {
    const results = [];
    for (const a of conn.accounts) {
      try {
        results.push({ ...(await api.checkPermissions(a.id)), accountName: a.name });
      } catch (err) {
        results.push({ accountId: a.id, accountName: a.name, ok: false, error: err.message, checks: [] });
      }
    }
    const missing = [...new Set(results.flatMap((r) => r.checks.filter((c) => !c.ok).map((c) => c.label)))];
    conn.permissions = { checkedAt: new Date().toISOString(), ok: results.every((r) => r.ok), missing, accounts: results };
    return conn.permissions;
  }
  const tokenOf = (body) => {
    const token = String((body || {}).token || '').trim();
    if (token.length < 20 || token.length > 300) throw badRequest('Enter a Cloudflare API token.');
    return token;
  };

  router.get('/api/cloudflare/accounts', active, (ctx) => ({ connections: owned(store.data.cloudflareAccounts, ctx).map(cfView) }));

  router.post('/api/cloudflare/accounts', active, async (ctx) => {
    const { token, label, accountId } = ctx.body || {};
    if (!token || typeof token !== 'string' || token.length < 20 || token.length > 300) throw badRequest('Enter a Cloudflare API token.');
    const api = cloudflareClient(cfg, token.trim());
    let accounts = [];
    try {
      accounts = await api.accounts();
    } catch (err) {
      if (!accountId) throw err;
    }
    if (accountId) {
      validateCfId(accountId, 'account');
      if (!accounts.some((a) => a.id === accountId)) accounts.push({ id: accountId, name: accountId });
    }
    if (!accounts.length) throw badRequest('The token cannot list any Cloudflare account. Add "Account Settings: Read" permission or enter the account ID.');
    const conn = {
      id: newId(),
      ownerId: ctx.user.id,
      label: String(label || accounts[0].name).slice(0, 60),
      accounts,
      tokenEnc: svc.seal(token.trim()),
      createdAt: new Date().toISOString(),
    };
    await checkConnection(conn, api);
    store.data.cloudflareAccounts.push(conn);
    store.audit(ctx.user.username, 'cloudflare.connected', conn.label);
    return { connection: cfView(conn) };
  });

  /** Replaces the API token (e.g. after adding permissions) while stacks and environments stay linked. */
  router.patch('/api/cloudflare/accounts/:id', active, async (ctx) => {
    const conn = findOwned(store.data.cloudflareAccounts, ctx, ctx.params.id);
    const b = ctx.body || {};
    if (b.label !== undefined) conn.label = String(b.label).trim().slice(0, 60) || conn.label;
    if (b.token !== undefined) {
      const token = tokenOf(b);
      const api = cloudflareClient(cfg, token);
      let listed = null;
      try {
        listed = await api.accounts();
      } catch (err) {
        if (err.status !== 400) throw err;
      }
      const accounts = listed && listed.length ? listed : conn.accounts;
      if (!listed) await api.tunnels(conn.accounts[0].id);
      const used = new Set([
        ...store.data.stacks.filter((s) => s.tunnel && s.tunnel.connectionId === conn.id).map((s) => s.tunnel.accountId),
        ...svc.envs.tunnelUsers((t) => t.connectionId === conn.id).map((id) => svc.envs.tunnelOf(id).accountId),
      ]);
      const lost = [...used].filter((id) => !accounts.some((a) => a.id === id));
      if (lost.length) throw badRequest(`The new token cannot access Cloudflare account ${lost.join(', ')}, which stacks or environments use.`);
      conn.accounts = accounts;
      conn.tokenEnc = svc.seal(token);
      await checkConnection(conn, api);
      store.audit(ctx.user.username, 'cloudflare.token_updated', conn.label);
    }
    conn.updatedAt = new Date().toISOString();
    return { connection: cfView(conn) };
  });

  router.post('/api/cloudflare/accounts/:id/check', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    await checkConnection(conn, api);
    return { connection: cfView(conn) };
  });

  router.delete('/api/cloudflare/accounts/:id', active, (ctx) => {
    const a = findOwned(store.data.cloudflareAccounts, ctx, ctx.params.id);
    const used = store.data.stacks.filter((s) => s.tunnel && s.tunnel.connectionId === a.id).map((s) => s.name);
    if (used.length) throw new HttpError(409, `This connection is used by stack(s): ${used.join(', ')}.`);
    store.data.cloudflareAccounts.splice(store.data.cloudflareAccounts.indexOf(a), 1);
    for (const id of svc.envs.tunnelUsers((t) => t.connectionId === a.id)) svc.envs.setTunnel(id, null);
    store.audit(ctx.user.username, 'cloudflare.disconnected', a.label);
    return { ok: true };
  });

  router.get('/api/cloudflare/accounts/:id/zones', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    return { zones: await api.zones(accountParam(ctx, conn)) };
  });

  router.get('/api/cloudflare/accounts/:id/tunnels', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    return { tunnels: await api.tunnels(accountParam(ctx, conn)) };
  });

  router.post('/api/cloudflare/accounts/:id/tunnels', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    const name = String((ctx.body || {}).name || '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(name)) throw badRequest('Tunnel name may contain letters, digits, ".", "-" and "_".');
    const t = await api.createTunnel(accountParam(ctx, conn), name);
    store.audit(ctx.user.username, 'tunnel.created', name);
    return { tunnel: { id: t.id, name: t.name } };
  });

  router.delete('/api/cloudflare/accounts/:id/tunnels/:tunnelId', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    const tunnelId = validateCfId(ctx.params.tunnelId, 'tunnel');
    const used = store.data.stacks.filter((s) => s.tunnel && s.tunnel.tunnelId === tunnelId).map((s) => s.name);
    const usedByEnv = (store.data.environments || []).filter((e) => e.tunnel && e.tunnel.tunnelId === tunnelId).map((e) => e.name);
    if (usedByEnv.length) throw new HttpError(409, `Tunnel connects edge environment(s): ${usedByEnv.join(', ')}.`);
    if (used.length) throw new HttpError(409, `Tunnel is linked to stack(s): ${used.join(', ')}.`);
    await api.deleteTunnel(accountParam(ctx, conn), tunnelId);
    for (const id of svc.envs.tunnelUsers((t) => t.tunnelId === tunnelId)) svc.envs.setTunnel(id, null);
    store.audit(ctx.user.username, 'tunnel.deleted', tunnelId);
    return { ok: true };
  });

  router.get('/api/cloudflare/accounts/:id/tunnels/:tunnelId/routes', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    return { routes: await api.routes(accountParam(ctx, conn), validateCfId(ctx.params.tunnelId, 'tunnel')) };
  });

  router.put('/api/cloudflare/accounts/:id/tunnels/:tunnelId/routes', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    const accountId = accountParam(ctx, conn);
    const tunnelId = validateCfId(ctx.params.tunnelId, 'tunnel');
    const { hostname, service, zoneId } = ctx.body || {};
    const host = validateHostname(hostname);
    if (typeof service !== 'string' || !/^(https?|tcp|ssh|rdp|unix|http_status):[^\s'"`]{1,250}$/.test(service)) throw badRequest('Service must look like http://container:port.');
    await api.upsertRoute(accountId, tunnelId, { hostname: host, service });
    if (zoneId) await api.ensureDns(validateCfId(zoneId, 'zone'), host, tunnelId);
    store.audit(ctx.user.username, 'tunnel.route_set', `${host} -> ${service}`);
    return { routes: await api.routes(accountId, tunnelId) };
  });

  router.delete('/api/cloudflare/accounts/:id/tunnels/:tunnelId/routes', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    const accountId = accountParam(ctx, conn);
    const tunnelId = validateCfId(ctx.params.tunnelId, 'tunnel');
    const host = validateHostname(String(ctx.query.hostname || ''));
    await api.removeRoute(accountId, tunnelId, host);
    if (ctx.query.zoneId) await api.removeDns(validateCfId(String(ctx.query.zoneId), 'zone'), host, tunnelId);
    store.audit(ctx.user.username, 'tunnel.route_removed', host);
    return { routes: await api.routes(accountId, tunnelId) };
  });

  /** Runs (or re-creates) a cloudflared connector container on the tunnel network. */
  router.post('/api/cloudflare/accounts/:id/tunnels/:tunnelId/connector', active, async (ctx) => {
    const { conn, api } = cf(ctx);
    const accountId = accountParam(ctx, conn);
    const tunnelId = validateCfId(ctx.params.tunnelId, 'tunnel');
    const tunnelName = String((ctx.body || {}).tunnelName || tunnelId).replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 40);
    const envId = svc.envs.idFromCtx(ctx, (ctx.body || {}).envId);
    const docker = svc.envs.docker(envId);
    const token = await api.tunnelToken(accountId, tunnelId);
    const network = getSettings(store).tunnelNetwork;
    const net = await docker.request('GET', `/networks/${encodeURIComponent(network)}`);
    if (net.status !== 200) {
      const c = await docker.request('POST', '/networks/create', { body: { Name: network, Driver: 'bridge', Labels: { 'dockelement.managed': 'true' } } });
      if (c.status >= 300) throw new HttpError(502, dockerErrorMessage(c));
    }
    const name = `cloudflared-${tunnelName}`;
    await docker.request('DELETE', `/containers/${encodeURIComponent(name)}`, { query: { force: 'true' } });
    const image = 'cloudflare/cloudflared:latest';
    const body = {
      Image: image,
      // docker run ... cloudflare/cloudflared:latest tunnel --no-autoupdate --protocol http2 --edge-ip-version 4 run --token <TOKEN>
      Cmd: cloudflaredCommand(token),
      Labels: { 'dockelement.tunnel': tunnelId, 'dockelement.managed': 'true' },
      HostConfig: { RestartPolicy: { Name: 'unless-stopped' }, NetworkMode: network },
    };
    let created = await docker.request('POST', '/containers/create', { query: { name }, body });
    if (created.status === 404) {
      const pull = await docker.request('POST', '/images/create', { query: { fromImage: 'cloudflare/cloudflared', tag: 'latest' }, timeout: 10 * 60 * 1000 });
      if (pull.status >= 300) throw new HttpError(502, dockerErrorMessage(pull));
      created = await docker.request('POST', '/containers/create', { query: { name }, body });
    }
    if (created.status >= 300) throw new HttpError(502, dockerErrorMessage(created));
    const started = await docker.request('POST', `/containers/${created.data.Id}/start`);
    if (started.status >= 300) throw new HttpError(502, dockerErrorMessage(started));
    store.audit(ctx.user.username, 'tunnel.connector_started', `${name} (${tunnelId}) on ${svc.envs.name(envId)}`);
    // The connector now runs on this environment: make it the default tunnel for its stacks.
    let assigned = false;
    if (!svc.envs.tunnelOf(envId)) {
      svc.envs.setTunnel(envId, { connectionId: conn.id, accountId, tunnelId, tunnelName: String((ctx.body || {}).tunnelName || tunnelId) });
      assigned = true;
    }
    return { containerId: created.data.Id, name, envId, assigned };
  });

  /**
   * cloudflared connectors on every environment, so the Tunnels page shows the
   * same picture whichever environment is selected. Connectors started by
   * DockElement carry a label; others (docker run ... --token, the edge agent's
   * compose profile) are recognised from the tunnel ID inside their token.
   */
  router.get('/api/cloudflare/connectors', active, async () => {
    const connectors = [];
    const errors = [];
    const envIds = [LOCAL_ENV, ...svc.envs.list.map((e) => e.id)];
    await Promise.all(envIds.map(async (envId) => {
      const envName = svc.envs.name(envId);
      const env = svc.envs.find(envId);
      if (env && env.status && env.status.lastCheck && !env.status.online) {
        errors.push({ envId, envName, error: 'offline' });
        return;
      }
      try {
        const docker = svc.envs.docker(envId);
        const r = await docker.request('GET', '/containers/json', { query: { all: 1 }, timeout: 8000 });
        if (r.status !== 200) throw new Error(dockerErrorMessage(r));
        for (const c of r.data) {
          const labelled = (c.Labels || {})['dockelement.tunnel'];
          let tunnelId = labelled || '';
          if (!tunnelId && /cloudflared/i.test(c.Image || '')) {
            tunnelId = tunnelIdFromToken(tokenFromArgs(c.Command));
            if (!tunnelId) {
              const ins = await docker.request('GET', `/containers/${encodeURIComponent(c.Id)}/json`, { timeout: 8000 }).catch(() => null);
              const envToken = ((ins && ins.data && ins.data.Config && ins.data.Config.Env) || []).find((e) => e.startsWith('TUNNEL_TOKEN='));
              tunnelId = tunnelIdFromToken(envToken ? envToken.slice('TUNNEL_TOKEN='.length) : '');
            }
          }
          if (!tunnelId) continue;
          connectors.push({ envId, envName, tunnelId, containerId: c.Id, name: String((c.Names || [])[0] || c.Id).replace(/^\//, ''), state: c.State, managed: !!labelled });
        }
      } catch (err) {
        errors.push({ envId, envName, error: err.message });
      }
    }));
    connectors.sort((a, b) => a.envName.localeCompare(b.envName) || a.name.localeCompare(b.name));
    return { connectors, errors };
  });
}

/** `... run --token <TOKEN>` / `--token=<TOKEN>` from a container command line. */
function tokenFromArgs(command) {
  const m = /--token(?:=|\s+)(\S+)/.exec(String(command || ''));
  return m ? m[1] : '';
}

/** Tunnel tokens are base64 JSON: { a: accountTag, t: tunnelId, s: secret }. */
export function tunnelIdFromToken(token) {
  if (!token || token.length > 4096) return '';
  try {
    const t = JSON.parse(Buffer.from(token, 'base64').toString('utf8')).t;
    return typeof t === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(t) ? t : '';
  } catch {
    return '';
  }
}
