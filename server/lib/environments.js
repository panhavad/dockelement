import fs from 'node:fs';
import path from 'node:path';
import { HttpError, notFound } from './http.js';
import { createEdgeClient } from './edge.js';
import { runStackOp } from './stack-runner.js';
import { getSettings } from './accounts.js';

export const LOCAL_ENV = 'local';
export const ENV_HEADER = 'x-dockelement-env';

/** Registry of Docker environments: the local engine plus remote edge agents. */
export class EnvService {
  constructor(svc) {
    this.svc = svc;
    this.clients = new Map();
    this.timer = null;
  }

  get list() {
    if (!Array.isArray(this.svc.store.data.environments)) this.svc.store.data.environments = [];
    return this.svc.store.data.environments;
  }

  find(id) {
    if (!id || id === LOCAL_ENV) return null;
    return this.list.find((e) => e.id === id) || null;
  }

  exists(id) {
    return id === LOCAL_ENV || !!this.find(id);
  }

  name(id) {
    if (!id || id === LOCAL_ENV) return getSettings(this.svc.store).localEnvName || 'Local';
    const env = this.find(id);
    return env ? env.name : id;
  }

  client(env) {
    const cacheKey = `${env.id}|${env.url}|${env.keyEnc}|${(env.access && env.access.clientId) || ''}|${(env.access && env.access.clientSecretEnc) || ''}`;
    const hit = this.clients.get(env.id);
    if (hit && hit.cacheKey === cacheKey) return hit.client;
    const client = createEdgeClient({
      name: env.name,
      url: env.url,
      key: this.svc.unseal(env.keyEnc),
      access: env.access && env.access.clientId ? { clientId: env.access.clientId, clientSecret: this.svc.unseal(env.access.clientSecretEnc) } : null,
      pollMs: this.svc.cfg.edgePollMs,
      uploadChunk: this.svc.cfg.edgeUploadChunk,
    });
    this.clients.set(env.id, { cacheKey, client });
    return client;
  }

  edge(id) {
    const env = this.find(id);
    if (!env) throw notFound('Environment not found.');
    return this.client(env);
  }

  docker(id = LOCAL_ENV) {
    if (!id || id === LOCAL_ENV) return this.svc.docker;
    return this.edge(id).docker;
  }

  /** Environment from an explicit id, `?env=` or the UI's header (in that order); defaults to local. */
  idFromCtx(ctx, explicit) {
    const id = String(explicit || ctx.query.env || ctx.req.headers[ENV_HEADER] || LOCAL_ENV);
    if (!this.exists(id)) throw new HttpError(404, 'Environment not found.');
    return id;
  }

  dockerFor(ctx, explicit) {
    return this.docker(this.idFromCtx(ctx, explicit));
  }

  executor(id) {
    if (!id || id === LOCAL_ENV) return { run: (spec, log) => runStackOp(this.svc.cfg, this.svc.docker, spec, log) };
    const client = this.edge(id);
    return { run: (spec, log) => client.runJob(spec, log) };
  }

  /** True when the stack folder on that host exists and is not empty (data left by an earlier move). */
  async stackFolderUsed(id, stackId) {
    if (!id || id === LOCAL_ENV) {
      try {
        return fs.readdirSync(path.join(this.svc.cfg.dataDir, 'stacks', stackId)).length > 0;
      } catch {
        return false;
      }
    }
    return this.edge(id).stackFolderUsed(stackId);
  }

  /**
   * Cloudflare tunnel whose connector runs on this environment; stacks deployed
   * there publish through it and migrations switch to it. Edge environments
   * created with a Cloudflare tunnel use that tunnel unless an admin changes it.
   */
  tunnelOf(id) {
    if (!id || id === LOCAL_ENV) return this.svc.store.data.localTunnel || null;
    const env = this.find(id);
    if (!env) return null;
    if ('stackTunnel' in env) return env.stackTunnel || null;
    return env.tunnel ? { connectionId: env.tunnel.connectionId, accountId: env.tunnel.accountId, tunnelId: env.tunnel.tunnelId, tunnelName: env.tunnel.tunnelName } : null;
  }

  setTunnel(id, tunnel) {
    const t = tunnel ? { connectionId: tunnel.connectionId, accountId: tunnel.accountId, tunnelId: tunnel.tunnelId, tunnelName: String(tunnel.tunnelName || '').slice(0, 100) } : null;
    if (!id || id === LOCAL_ENV) this.svc.store.data.localTunnel = t;
    else {
      const env = this.find(id);
      if (!env) throw notFound('Environment not found.');
      env.stackTunnel = t;
    }
    this.svc.store.save();
    return t;
  }

  /** Environment ids whose assigned tunnel matches `pred`. */
  tunnelUsers(pred) {
    return [LOCAL_ENV, ...this.list.map((e) => e.id)].filter((id) => {
      const t = this.tunnelOf(id);
      return t && pred(t);
    });
  }

  async check(env) {
    const prev = env.status || {};
    try {
      const info = await this.client(env).info();
      env.status = {
        online: true,
        lastSeen: new Date().toISOString(),
        lastCheck: new Date().toISOString(),
        agentVersion: info.version,
        features: Array.isArray(info.features) ? info.features : [],
        hostname: info.hostname,
        platform: info.platform,
        dockerReachable: !!info.docker && info.docker.reachable,
        dockerVersion: info.docker && info.docker.version,
        containers: info.docker && info.docker.containers,
        running: info.docker && info.docker.running,
        ncpu: info.docker && info.docker.ncpu,
        memTotal: info.docker && info.docker.memTotal,
        error: info.docker && !info.docker.reachable ? 'Docker engine on the edge host is not reachable.' : '',
      };
      if (!prev.online) this.svc.store.audit('system', 'environment.online', env.name);
    } catch (err) {
      env.status = { ...prev, online: false, lastCheck: new Date().toISOString(), error: err.message };
      if (prev.online) this.svc.store.audit('system', 'environment.offline', `${env.name}: ${err.message}`);
    }
    this.svc.store.save();
    return env.status;
  }

  async checkAll() {
    await Promise.all(this.list.map((e) => this.check(e).catch(() => {})));
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.checkAll(), this.svc.cfg.edgeHeartbeatMs);
    this.timer.unref();
    setTimeout(() => this.checkAll(), 1000).unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}
