import { HttpError, badRequest, notFound } from '../lib/http.js';
import { active } from '../lib/accounts.js';
import { newId, randomToken, safeEqual } from '../lib/security.js';
import { STACK_NAME_RE, parseCompose, safeRelativePath, stackUrl } from '../lib/stacks.js';
import { validateGitUrl, validateBranch } from '../lib/git.js';
import { validateRepoName } from '../lib/github.js';
import { validateHostname, validateCfId, cloudflareClient } from '../lib/cloudflare.js';
import { dockerErrorMessage } from '../lib/docker.js';
import { LOCAL_ENV } from '../lib/environments.js';
import { validateTunnelChoice } from '../lib/migrate.js';
import { composeFromInspect, composeProjectOf, isOneOff, projectSourceInfo } from '../lib/compose-import.js';

export function registerStackRoutes(router, svc) {
  const { store, stacks } = svc;

  const find = (id) => {
    const s = store.data.stacks.find((x) => x.id === id);
    if (!s) throw notFound('Stack not found.');
    return s;
  };

  const canUseGithub = (user, accountId) => {
    const a = store.data.githubAccounts.find((x) => x.id === accountId);
    if (!a) throw badRequest('GitHub account not found.');
    if (a.ownerId !== user.id && user.role !== 'admin') throw badRequest('You can only use your own GitHub accounts.');
  };
  const canUseCloudflare = (user, connectionId) => {
    const a = store.data.cloudflareAccounts.find((x) => x.id === connectionId);
    if (!a) throw badRequest('Cloudflare connection not found.');
    if (a.ownerId !== user.id && user.role !== 'admin') throw badRequest('You can only use your own Cloudflare connections.');
  };

  const view = (s, ctx, full = true) => ({
    id: s.id,
    name: s.name,
    envId: s.envId || 'local',
    envName: svc.envs.name(s.envId || 'local'),
    source: s.source,
    status: s.status,
    error: s.error || '',
    createdBy: s.createdBy,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    lastDeployAt: s.lastDeployAt || null,
    importedAt: s.importedAt || null,
    migratedAt: s.migratedAt || null,
    git: s.git || null,
    polling: s.polling || { enabled: false, intervalSec: 300 },
    tunnel: s.tunnel || null,
    url: stackUrl(s),
    busy: stacks.busy.has(s.id),
    ...(full
      ? {
          compose: s.source === 'git' ? stacks.composeText(s) : s.compose || '',
          env: stacks.env(s),
          log: s.log || [],
          webhookUrl: s.webhookToken ? `${ctx.origin}/api/webhooks/stacks/${s.webhookToken}` : '',
        }
      : {}),
  });

  function applyInput(stack, b, user, isNew) {
    if (isNew) {
      if (!STACK_NAME_RE.test(b.name || '')) throw badRequest('Stack name must start with a letter or digit and contain only lowercase letters, digits, "-" or "_".');
      if (store.data.stacks.some((s) => s.name === b.name && (s.envId || 'local') === (stack.envId || 'local'))) throw new HttpError(409, 'A stack with that name already exists in this environment.');
      stack.name = b.name;
      if (!['editor', 'git'].includes(b.source)) throw badRequest('Source must be "editor" or "git".');
      stack.source = b.source;
    }
    if (stack.source === 'editor') {
      if (b.compose !== undefined || isNew) {
        parseCompose(b.compose);
        stack.compose = b.compose;
      }
    } else if (b.git || isNew) {
      const g = b.git || {};
      const git = { ...(stack.git || {}) };
      git.provider = g.provider === 'github' ? 'github' : 'url';
      if (git.provider === 'github') {
        if (g.accountId !== stack.git?.accountId) canUseGithub(user, g.accountId);
        git.accountId = g.accountId;
        git.repo = validateRepoName(g.repo);
        delete git.url;
      } else {
        try {
          git.url = validateGitUrl(g.url);
        } catch (err) {
          throw badRequest(err.message);
        }
        delete git.accountId;
        delete git.repo;
      }
      try {
        git.branch = validateBranch(g.branch || 'main');
      } catch (err) {
        throw badRequest(err.message);
      }
      git.composePath = safeRelativePath(g.composePath || 'docker-compose.yml');
      if (stack.git && (stack.git.repo !== git.repo || stack.git.url !== git.url || stack.git.branch !== git.branch)) git.commit = null;
      stack.git = git;
    }
    if (b.env !== undefined) stacks.setEnv(stack, b.env);
    if (b.polling !== undefined) {
      const interval = Number(b.polling.intervalSec) || 300;
      if (interval < 30 || interval > 86400) throw badRequest('Polling interval must be between 30 seconds and 24 hours.');
      stack.polling = { ...(stack.polling || {}), enabled: stack.source === 'git' && !!b.polling.enabled, intervalSec: interval };
    }
    if (b.webhook !== undefined) {
      if (b.webhook && !stack.webhookToken) stack.webhookToken = randomToken(24);
      if (!b.webhook) delete stack.webhookToken;
    }
    if (b.tunnel !== undefined) {
      const previous = stack.tunnel;
      if (!b.tunnel || !b.tunnel.tunnelId) stack.tunnel = null;
      else {
        const t = b.tunnel;
        if (!previous || previous.connectionId !== t.connectionId) canUseCloudflare(user, t.connectionId);
        const port = Number(t.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw badRequest('Tunnel target port must be between 1 and 65535.');
        if (!t.service || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(t.service)) throw badRequest('Select the compose service to publish.');
        stack.tunnel = {
          connectionId: t.connectionId,
          accountId: validateCfId(t.accountId, 'Cloudflare account'),
          tunnelId: validateCfId(t.tunnelId, 'tunnel'),
          tunnelName: String(t.tunnelName || '').slice(0, 100),
          zoneId: t.zoneId ? validateCfId(t.zoneId, 'zone') : '',
          zoneName: String(t.zoneName || '').slice(0, 253),
          hostname: validateHostname(t.hostname),
          service: t.service,
          port,
          scheme: t.scheme === 'https' ? 'https' : 'http',
        };
      }
      if (previous && previous.hostname && (!stack.tunnel || previous.hostname !== stack.tunnel.hostname || previous.tunnelId !== stack.tunnel.tunnelId)) {
        stack.pendingUnpublish = previous;
      }
    }
    stack.updatedAt = new Date().toISOString();
  }

  async function flushUnpublish(stack, ctx) {
    if (!stack.pendingUnpublish) return;
    try {
      await stacks.unpublish(stack, stack.pendingUnpublish);
    } catch (err) {
      store.audit(ctx.user.username, 'stack.unpublish_failed', `${stack.name}: ${err.message}`);
    }
    delete stack.pendingUnpublish;
  }

  router.get('/api/stacks', active, (ctx) => ({ stacks: store.data.stacks.map((s) => view(s, ctx, false)) }));

  // ---- compose projects deployed outside DockElement (adopt / migrate) ----
  async function dockerJson(docker, apiPath, query) {
    const r = await docker.request('GET', apiPath, { query });
    if (r.status !== 200) throw new HttpError(r.status === 404 ? 404 : 502, dockerErrorMessage(r));
    return r.data;
  }

  async function discover(ctx) {
    const envId = svc.envs.idFromCtx(ctx);
    const docker = svc.envs.docker(envId);
    const list = await dockerJson(docker, '/containers/json', { all: 1 });
    const managed = new Set(store.data.stacks.filter((s) => (s.envId || LOCAL_ENV) === envId).map((s) => s.name));
    const selfId = envId === LOCAL_ENV && svc.selfContainerId ? svc.selfContainerId() : null;
    const projects = new Map();
    for (const c of list) {
      const name = composeProjectOf(c.Labels);
      if (!name || managed.has(name) || isOneOff(c.Labels)) continue;
      const p = projects.get(name) || { name, total: 0, running: 0, services: new Set(), containers: [], containsSelf: false };
      p.total++;
      if (c.State === 'running') p.running++;
      p.services.add((c.Labels || {})['com.docker.compose.service'] || '');
      p.containers.push(c);
      if (selfId && (c.Id === selfId || c.Id.startsWith(selfId) || selfId.startsWith(c.Id))) p.containsSelf = true;
      projects.set(name, p);
    }
    return { envId, docker, projects };
  }

  const importBlocker = (p) => {
    if (p.containsSelf) return 'This project runs DockElement itself; manage it from the host (e.g. the NAS Docker app).';
    if (!STACK_NAME_RE.test(p.name)) return 'The project name is not a valid DockElement stack name.';
    return '';
  };

  router.get('/api/stacks/discovered', active, async (ctx) => {
    const { projects } = await discover(ctx);
    return {
      projects: [...projects.values()]
        .map((p) => ({ name: p.name, total: p.total, running: p.running, services: [...p.services].filter(Boolean).sort(), ...projectSourceInfo(p.containers), importable: !importBlocker(p), reason: importBlocker(p) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

  router.get('/api/stacks/discovered/:project', active, async (ctx) => {
    const { docker, projects } = await discover(ctx);
    const p = projects.get(ctx.params.project);
    if (!p) throw notFound('No unmanaged compose project with that name in this environment.');
    const inspects = await Promise.all(p.containers.map((c) => dockerJson(docker, `/containers/${encodeURIComponent(c.Id)}/json`)));
    const images = {};
    for (const id of new Set(inspects.map((c) => c.Image).filter(Boolean))) {
      images[id] = await dockerJson(docker, `/images/${encodeURIComponent(id)}/json`).catch(() => ({}));
    }
    const result = composeFromInspect(p.name, inspects, images);
    return { name: p.name, ...result, ...projectSourceInfo(inspects), importable: !importBlocker(p), reason: importBlocker(p) };
  });

  router.post('/api/stacks/import', active, async (ctx) => {
    const b = ctx.body || {};
    const { envId, projects } = await discover(ctx);
    const p = projects.get(String(b.project || ''));
    if (!p) throw notFound('No unmanaged compose project with that name in this environment.');
    const blocker = importBlocker(p);
    if (blocker) throw badRequest(blocker);
    const now = new Date().toISOString();
    const stack = { id: newId(), status: 'deployed', log: [], createdBy: ctx.user.username, createdAt: now, polling: { enabled: false, intervalSec: 300 }, importedAt: now };
    if (envId !== LOCAL_ENV) stack.envId = envId;
    applyInput(stack, { name: p.name, source: 'editor', compose: b.compose, env: b.env }, ctx.user, true);
    delete stack.pendingUnpublish;
    stacks.log(stack, `Imported running compose project "${p.name}" (${p.running}/${p.total} containers running) by ${ctx.user.username}. Containers were left untouched.`);
    store.data.stacks.push(stack);
    store.audit(ctx.user.username, 'stack.imported', `${stack.name}${envId !== LOCAL_ENV ? ` [${svc.envs.name(envId)}]` : ''}`);
    if (b.redeploy) stacks.deploy(stack, { pull: false, reason: 'import', actor: ctx.user.username });
    else store.save();
    ctx.status = 201;
    return { stack: view(stack, ctx) };
  });

  router.get('/api/stacks/:id', active, (ctx) => ({ stack: view(find(ctx.params.id), ctx) }));

  router.post('/api/stacks', active, (ctx) => {
    const b = ctx.body || {};
    const stack = { id: newId(), status: 'created', log: [], createdBy: ctx.user.username, createdAt: new Date().toISOString(), polling: { enabled: false, intervalSec: 300 } };
    const envId = svc.envs.idFromCtx(ctx, b.envId);
    if (envId !== 'local') stack.envId = envId;
    applyInput(stack, b, ctx.user, true);
    delete stack.pendingUnpublish;
    store.data.stacks.push(stack);
    store.audit(ctx.user.username, 'stack.created', `${stack.name}${envId !== 'local' ? ` [${svc.envs.name(envId)}]` : ''}`);
    if (b.deploy) stacks.deploy(stack, { pull: !!b.pull, actor: ctx.user.username });
    ctx.status = 201;
    return { stack: view(stack, ctx) };
  });

  router.put('/api/stacks/:id', active, async (ctx) => {
    const stack = find(ctx.params.id);
    if (stacks.busy.has(stack.id)) throw new HttpError(409, 'The stack is busy. Wait for the current operation to finish.');
    const b = ctx.body || {};
    applyInput(stack, b, ctx.user, false);
    store.audit(ctx.user.username, 'stack.updated', stack.name);
    await flushUnpublish(stack, ctx);
    if (b.deploy) stacks.deploy(stack, { pull: !!b.pull, actor: ctx.user.username });
    store.save();
    return { stack: view(stack, ctx) };
  });

  router.post('/api/stacks/:id/deploy', active, (ctx) => {
    const stack = find(ctx.params.id);
    stacks.deploy(stack, { pull: !!(ctx.body || {}).pull, actor: ctx.user.username });
    ctx.status = 202;
    return { stack: view(stack, ctx) };
  });

  router.post('/api/stacks/:id/check', active, async (ctx) => {
    const stack = find(ctx.params.id);
    if (stack.source !== 'git') throw badRequest('Only Git stacks can be checked for updates.');
    const sha = await stacks.remoteCommit(stack).catch((err) => {
      throw badRequest(err.message);
    });
    return { remoteCommit: sha, deployedCommit: stack.git.commit || null, updateAvailable: sha !== stack.git.commit };
  });

  router.post('/api/stacks/:id/release', active, (ctx) => {
    const stack = find(ctx.params.id);
    if (stacks.busy.has(stack.id)) throw new HttpError(409, 'The stack is busy. Wait for the current operation to finish.');
    stacks.release(stack, { actor: ctx.user.username });
    return { ok: true };
  });

  // ---- move a stack (data, configuration and tunnel route) to another environment ----
  router.get('/api/stacks/:id/migrate', active, async (ctx) => {
    const stack = find(ctx.params.id);
    return { plan: await svc.migrations.plan(stack, String(ctx.query.target || ''), { replaceStale: ctx.query.replace === '1' }) };
  });

  router.post('/api/stacks/:id/migrate', active, async (ctx) => {
    const stack = find(ctx.params.id);
    const b = ctx.body || {};
    const tunnel = validateTunnelChoice(svc, ctx.user, b.tunnel);
    if (tunnel) {
      const conn = store.data.cloudflareAccounts.find((a) => a.id === tunnel.connectionId);
      const found = (await cloudflareClient(svc.cfg, svc.unseal(conn.tokenEnc)).tunnels(tunnel.accountId)).find((t) => t.id === tunnel.tunnelId);
      if (!found) throw badRequest('That tunnel does not exist in the Cloudflare account.');
      tunnel.tunnelName = found.name;
    }
    await svc.migrations.start(stack, {
      targetId: String(b.target || ''),
      tunnel,
      rememberTunnel: !!b.rememberTunnel && ctx.user.role === 'admin',
      removeSource: !!b.removeSource,
      replaceStale: !!b.replaceStale,
      actor: ctx.user.username,
    });
    ctx.status = 202;
    return { stack: view(stack, ctx) };
  });

  router.post('/api/stacks/:id/:action', active, async (ctx) => {
    const stack = find(ctx.params.id);
    if (!['stop', 'start', 'restart', 'down'].includes(ctx.params.action)) throw notFound();
    await stacks.action(stack, ctx.params.action);
    store.audit(ctx.user.username, `stack.${ctx.params.action}`, stack.name);
    return { stack: view(stack, ctx) };
  });

  router.delete('/api/stacks/:id', active, async (ctx) => {
    const stack = find(ctx.params.id);
    await stacks.remove(stack, { removeVolumes: ctx.query.volumes === '1', actor: ctx.user.username });
    return { ok: true };
  });

  router.post('/api/webhooks/stacks/:token', (ctx) => {
    const token = ctx.params.token;
    const stack = store.data.stacks.find((s) => s.webhookToken && safeEqual(s.webhookToken, token));
    if (!stack) throw notFound();
    if (stacks.busy.has(stack.id)) return { ok: true, queued: false, message: 'Deployment already running.' };
    stacks.deploy(stack, { reason: 'webhook', actor: 'webhook' });
    ctx.status = 202;
    return { ok: true, queued: true };
  });
}
