import fs from 'node:fs';
import os from 'node:os';
import { HttpError, badRequest, notFound } from '../lib/http.js';
import { active } from '../lib/accounts.js';
import { demuxLogs, dockerErrorMessage } from '../lib/docker.js';
import { newId } from '../lib/security.js';
import { PUBLIC_RULES, isAllowed } from '../lib/docker-rules.js';
import { LOCAL_ENV } from '../lib/environments.js';

const QUERY_KEYS = new Set(['all', 'size', 'filters', 'force', 'v', 't', 'signal', 'noprune', 'link', 'ps_args', 'digests']);

/**
 * Own container ID. The hostname only equals the ID with bridge networking, so
 * the mount table (which lists /var/lib/docker/containers/<id>/...) is used first;
 * this also works with `network_mode: host`.
 */
export function selfContainerIdFrom(mountinfo, hostname) {
  const m = /\/containers\/([0-9a-f]{64})\//.exec(mountinfo || '');
  if (m) return m[1];
  return /^[0-9a-f]{12,64}$/.test(hostname || '') ? hostname : null;
}

function selfContainerId() {
  try {
    if (!fs.existsSync('/.dockerenv')) return null;
    const mountinfo = fs.existsSync('/proc/self/mountinfo') ? fs.readFileSync('/proc/self/mountinfo', 'utf8') : '';
    return selfContainerIdFrom(mountinfo, os.hostname());
  } catch {
    return null;
  }
}

export function registerDockerRoutes(router, svc) {
  const { store, envs } = svc;
  const detectedSelfId = selfContainerId();
  const ownId = () => (svc.cfg.selfContainerId !== undefined ? svc.cfg.selfContainerId : detectedSelfId);
  svc.selfContainerId = ownId;
  const jobs = new Map();

  function job(kind, fn) {
    const j = { id: newId(), kind, status: 'running', log: [], startedAt: Date.now() };
    jobs.set(j.id, j);
    for (const [k, v] of jobs) if (Date.now() - v.startedAt > 3600000) jobs.delete(k);
    fn(j)
      .then(() => { j.status = 'done'; })
      .catch((err) => { j.status = 'error'; j.error = err.message; });
    return j;
  }

  router.get('/api/jobs/:id', active, (ctx) => {
    const j = jobs.get(ctx.params.id);
    if (!j) throw notFound('Job not found.');
    return { id: j.id, kind: j.kind, status: j.status, error: j.error || '', log: j.log.slice(-200) };
  });

  router.get('/api/docker/status', active, async (ctx) => {
    const envId = envs.idFromCtx(ctx);
    const docker = envs.docker(envId);
    const base = { envId, envName: envs.name(envId), host: docker.host };
    try {
      const r = await docker.request('GET', '/version', { timeout: 4000 });
      return { ...base, reachable: r.status === 200, version: r.data && r.data.Version, apiVersion: r.data && r.data.ApiVersion, os: r.data && r.data.Os, selfId: envId === LOCAL_ENV ? ownId() : null };
    } catch (err) {
      return { ...base, reachable: false, error: err.message };
    }
  });

  router.get('/api/docker/containers/:id/logs', active, async (ctx) => {
    const docker = envs.dockerFor(ctx);
    const tail = Math.min(Math.max(Number(ctx.query.tail) || 300, 10), 5000);
    const r = await docker.request('GET', `/containers/${encodeURIComponent(ctx.params.id)}/logs`, {
      query: { stdout: 1, stderr: 1, tail, timestamps: ctx.query.timestamps === '1' ? 1 : 0 },
      raw: true,
    });
    if (r.status >= 300) throw new HttpError(r.status === 404 ? 404 : 502, dockerErrorMessage({ ...r, data: r.data.toString('utf8') }));
    return { logs: demuxLogs(r.data) };
  });

  router.get('/api/docker/containers/:id/stats', active, async (ctx) => {
    const docker = envs.dockerFor(ctx);
    const r = await docker.request('GET', `/containers/${encodeURIComponent(ctx.params.id)}/stats`, { query: { stream: 'false', 'one-shot': 'true' }, timeout: 15000 });
    if (r.status >= 300) throw new HttpError(502, dockerErrorMessage(r));
    return r.data;
  });

  router.post('/api/docker/images/pull', active, (ctx) => {
    const image = String((ctx.body || {}).image || '').trim();
    if (!/^[a-z0-9][a-z0-9._\/:@-]{0,250}$/i.test(image)) throw badRequest('Invalid image reference.');
    const [fromImage, tag] = splitImage(image);
    const docker = envs.dockerFor(ctx);
    store.audit(ctx.user.username, 'image.pull', image);
    const j = job('pull', async (jb) => {
      jb.log.push(`Pulling ${fromImage}:${tag}`);
      const r = await docker.request('POST', '/images/create', { query: { fromImage, tag }, timeout: 15 * 60 * 1000 });
      const lines = String(r.data || '').split('\n').filter(Boolean);
      for (const l of lines) {
        try {
          const o = JSON.parse(l);
          if (o.error) throw new Error(o.error);
          if (o.status && !o.progressDetail?.current) jb.log.push(`${o.id ? `${o.id}: ` : ''}${o.status}`);
        } catch (err) {
          if (err instanceof SyntaxError) continue;
          throw err;
        }
      }
      if (r.status >= 300) throw new Error(dockerErrorMessage(r));
      jb.log.push('Pull complete.');
    });
    ctx.status = 202;
    return { jobId: j.id };
  });

  router.post('/api/docker/containers/run', active, async (ctx) => {
    const docker = envs.dockerFor(ctx);
    const b = ctx.body || {};
    const image = String(b.image || '').trim();
    if (!/^[a-z0-9][a-z0-9._\/:@-]{0,250}$/i.test(image)) throw badRequest('Invalid image reference.');
    if (b.name && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(b.name)) throw badRequest('Invalid container name.');
    const ExposedPorts = {};
    const PortBindings = {};
    for (const p of b.ports || []) {
      const cp = Number(p.container);
      const hp = Number(p.host);
      const proto = p.protocol === 'udp' ? 'udp' : 'tcp';
      if (!Number.isInteger(cp) || cp < 1 || cp > 65535) throw badRequest('Invalid container port.');
      ExposedPorts[`${cp}/${proto}`] = {};
      if (p.host) {
        if (!Number.isInteger(hp) || hp < 1 || hp > 65535) throw badRequest('Invalid host port.');
        PortBindings[`${cp}/${proto}`] = [{ HostPort: String(hp) }];
      }
    }
    const Env = (b.env || []).filter((e) => e && e.key).map((e) => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.key)) throw badRequest(`Invalid environment variable "${e.key}".`);
      return `${e.key}=${e.value ?? ''}`;
    });
    const Binds = (b.volumes || []).filter((v) => v && v.source && v.target).map((v) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(v.source)) throw badRequest('Only named volumes can be mounted from the quick-run form.');
      if (!String(v.target).startsWith('/')) throw badRequest('Mount target must be an absolute path.');
      return `${v.source}:${v.target}`;
    });
    const restart = ['no', 'always', 'unless-stopped', 'on-failure'].includes(b.restart) ? b.restart : 'unless-stopped';
    const body = {
      Image: image,
      Env,
      ExposedPorts,
      Labels: { 'dockelement.created-by': ctx.user.username },
      HostConfig: { PortBindings, Binds, RestartPolicy: { Name: restart }, ...(b.network ? { NetworkMode: String(b.network) } : {}) },
    };
    let created = await docker.request('POST', '/containers/create', { query: b.name ? { name: b.name } : undefined, body });
    if (created.status === 404) {
      const [fromImage, tag] = splitImage(image);
      const pull = await docker.request('POST', '/images/create', { query: { fromImage, tag }, timeout: 15 * 60 * 1000 });
      if (pull.status >= 300) throw new HttpError(502, dockerErrorMessage(pull));
      created = await docker.request('POST', '/containers/create', { query: b.name ? { name: b.name } : undefined, body });
    }
    if (created.status >= 300) throw new HttpError(created.status === 409 ? 409 : 502, dockerErrorMessage(created));
    const started = await docker.request('POST', `/containers/${created.data.Id}/start`);
    if (started.status >= 300) throw new HttpError(502, dockerErrorMessage(started));
    store.audit(ctx.user.username, 'container.run', `${b.name || created.data.Id.slice(0, 12)} (${image})`);
    return { id: created.data.Id };
  });

  async function proxy(ctx) {
    const apiPath = `/${ctx.params.rest}`;
    const method = ctx.method === 'HEAD' ? 'GET' : ctx.method;
    if (!isAllowed(PUBLIC_RULES, method, apiPath)) throw new HttpError(403, 'This Docker operation is not permitted.');
    const envId = envs.idFromCtx(ctx);
    const docker = envs.docker(envId);
    const selfId = envId === LOCAL_ENV ? ownId() : null;
    if (selfId && method !== 'GET' && apiPath.startsWith('/containers/')) {
      const target = decodeURIComponent(apiPath.split('/')[2]);
      // Resolve names and short IDs to the full ID before comparing.
      const inspected = await docker.request('GET', `/containers/${encodeURIComponent(target)}/json`, { timeout: 10000 }).catch(() => null);
      const targetId = inspected && inspected.status === 200 && inspected.data && inspected.data.Id ? inspected.data.Id : target;
      if (targetId === selfId || selfId.startsWith(targetId)) throw badRequest('DockElement cannot stop or remove its own container.');
    }
    const query = {};
    for (const [k, v] of Object.entries(ctx.query)) if (QUERY_KEYS.has(k)) query[k] = v;
    let body;
    if (method === 'POST' && /\/(create|connect|disconnect)$/.test(apiPath)) body = ctx.body || {};
    const r = await docker.request(method, apiPath, { query, body, timeout: 120000 });
    if (r.status >= 400) throw new HttpError(r.status === 404 ? 404 : r.status === 409 ? 409 : r.status === 400 ? 400 : 502, dockerErrorMessage(r));
    if (method !== 'GET') store.audit(ctx.user.username, `docker.${method.toLowerCase()}`, `${envId === LOCAL_ENV ? '' : `[${envs.name(envId)}] `}${apiPath}`);
    if (r.status === 204 || r.data === '') return { ok: true };
    return r.data;
  }

  router.get('/api/docker/*', active, proxy);
  router.post('/api/docker/*', active, proxy);
  router.delete('/api/docker/*', active, proxy);
}

export function splitImage(image) {
  const at = image.indexOf('@');
  if (at > 0) return [image.slice(0, at), image.slice(at + 1)];
  const lastSlash = image.lastIndexOf('/');
  const colon = image.lastIndexOf(':');
  if (colon > lastSlash) return [image.slice(0, colon), image.slice(colon + 1)];
  return [image, 'latest'];
}
