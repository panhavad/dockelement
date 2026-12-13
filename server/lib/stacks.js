import fs from 'node:fs';
import path from 'node:path';
import { remoteHead } from './git.js';
import { cloudflareClient } from './cloudflare.js';
import { getSettings } from './accounts.js';
import { HttpError } from './http.js';
import { STACK_NAME_RE, ENV_KEY_RE, parseCompose, buildTunnelOverride, safeRelativePath } from './stack-runner.js';

export { STACK_NAME_RE, ENV_KEY_RE, parseCompose, buildTunnelOverride, safeRelativePath };

const MAX_LOG_LINES = 400;
export const stackEnvId = (stack) => stack.envId || 'local';

export function serviceContainerName(doc, project, service) {
  const def = doc.services[service] || {};
  return def.container_name || `${project}-${service}-1`;
}

export function stackUrl(stack) {
  return stack.tunnel && stack.tunnel.hostname ? `https://${stack.tunnel.hostname}` : '';
}

/**
 * Orchestrates stacks (status, locking, logs, Cloudflare publishing). The
 * compose work itself is delegated to the executor of the stack's environment:
 * the local runner, or a remote edge agent.
 */
export class StackService {
  constructor(svc) {
    this.svc = svc;
    this.busy = new Set();
  }

  get stacks() {
    return this.svc.store.data.stacks;
  }

  dir(stack) {
    return path.join(this.svc.cfg.dataDir, 'stacks', stack.id);
  }

  env(stack) {
    if (!stack.envEnc) return [];
    try {
      return JSON.parse(this.svc.unseal(stack.envEnc));
    } catch {
      return [];
    }
  }

  setEnv(stack, list) {
    const clean = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || !item.key) continue;
      if (!ENV_KEY_RE.test(item.key)) throw new HttpError(400, `Invalid environment variable name "${item.key}".`);
      clean.push({ key: item.key, value: String(item.value ?? '') });
    }
    stack.envEnc = clean.length ? this.svc.seal(JSON.stringify(clean)) : '';
  }

  gitSource(stack) {
    const g = stack.git || {};
    if (g.provider === 'github') {
      const acct = this.svc.store.data.githubAccounts.find((a) => a.id === g.accountId);
      if (!acct) throw new HttpError(400, 'The GitHub account linked to this stack no longer exists.');
      return { url: `${this.svc.cfg.githubWeb}/${g.repo}.git`, auth: { username: acct.username, token: this.svc.unseal(acct.tokenEnc) } };
    }
    return { url: g.url, auth: null };
  }

  async remoteCommit(stack) {
    const { url, auth } = this.gitSource(stack);
    return remoteHead(this.svc.cfg, { url, branch: stack.git.branch, auth });
  }

  log(stack, line) {
    const stamp = new Date().toISOString().slice(11, 19);
    for (const l of String(line).split(/\r?\n/)) {
      if (!l.trim()) continue;
      stack.log.push(`[${stamp}] ${l}`);
    }
    if (stack.log.length > MAX_LOG_LINES) stack.log.splice(0, stack.log.length - MAX_LOG_LINES);
  }

  /** Everything an executor needs, including decrypted secrets. */
  spec(stack, op, extra = {}) {
    const s = {
      op,
      id: stack.id,
      name: stack.name,
      source: stack.source,
      compose: stack.source === 'editor' ? stack.compose || '' : '',
      env: this.env(stack),
      tunnel: stack.tunnel && stack.tunnel.tunnelId && stack.tunnel.service ? { service: stack.tunnel.service, network: getSettings(this.svc.store).tunnelNetwork } : null,
      ...extra,
    };
    if (stack.source === 'git') {
      const { url, auth } = this.gitSource(stack);
      s.git = { url, branch: stack.git.branch, composePath: stack.git.composePath };
      s.gitAuth = auth;
    }
    return s;
  }

  async execute(stack, op, extra) {
    const envId = stackEnvId(stack);
    const executor = this.svc.envs.executor(envId);
    if (envId !== 'local') this.log(stack, `Running on edge environment "${this.svc.envs.name(envId)}"`);
    const result = await executor.run(this.spec(stack, op, extra), (l) => this.log(stack, l));
    if (envId !== 'local' && result && result.composeText) stack.composeCache = result.composeText;
    return result || {};
  }

  cloudflare(tunnel) {
    const acct = this.svc.store.data.cloudflareAccounts.find((a) => a.id === tunnel.connectionId);
    if (!acct) throw new HttpError(400, 'The Cloudflare connection linked to this stack no longer exists.');
    return cloudflareClient(this.svc.cfg, this.svc.unseal(acct.tokenEnc));
  }

  async publish(stack, doc) {
    const t = stack.tunnel;
    const container = serviceContainerName(doc, stack.name, t.service);
    const service = `${t.scheme || 'http'}://${container}:${t.port}`;
    const cf = this.cloudflare(t);
    this.log(stack, `Publishing https://${t.hostname} -> ${service} via tunnel ${t.tunnelName || t.tunnelId}`);
    await cf.upsertRoute(t.accountId, t.tunnelId, { hostname: t.hostname, service });
    if (t.zoneId) await cf.ensureDns(t.zoneId, t.hostname, t.tunnelId);
    t.publishedService = service;
    t.publishedAt = new Date().toISOString();
  }

  async unpublish(stack, tunnel = stack.tunnel) {
    if (!tunnel || !tunnel.tunnelId || !tunnel.hostname) return;
    const cf = this.cloudflare(tunnel);
    await cf.removeRoute(tunnel.accountId, tunnel.tunnelId, tunnel.hostname);
    const zoneId = tunnel.zoneId || ((await cf.zoneFor(tunnel.accountId, tunnel.hostname)) || {}).id;
    if (zoneId) await cf.removeDns(zoneId, tunnel.hostname, tunnel.tunnelId);
  }

  lock(stack) {
    if (this.busy.has(stack.id)) throw new HttpError(409, 'Another operation is already running for this stack.');
    this.busy.add(stack.id);
  }

  /** Starts a deployment in the background and returns its promise. */
  deploy(stack, { pull = false, reason = 'manual', actor = 'system' } = {}) {
    this.lock(stack);
    stack.status = 'deploying';
    stack.log = [];
    this.log(stack, `Deployment started (${reason}) by ${actor}`);
    this.svc.store.save();
    const job = this.runDeploy(stack, { pull }).finally(() => {
      this.busy.delete(stack.id);
      this.svc.store.save();
    });
    stack._job = job;
    return job;
  }

  async runDeploy(stack, { pull }) {
    const { store } = this.svc;
    try {
      const { commit, composeText } = await this.execute(stack, 'deploy', { pull });
      if (stack.tunnel && stack.tunnel.tunnelId && stack.tunnel.hostname) await this.publish(stack, parseCompose(composeText));
      if (commit) {
        stack.git.commit = commit;
        this.log(stack, `Deployed commit ${commit.slice(0, 7)}`);
      }
      stack.status = 'deployed';
      stack.error = '';
      stack.lastDeployAt = new Date().toISOString();
      this.log(stack, 'Deployment finished successfully.');
      store.audit('system', 'stack.deployed', stack.name);
    } catch (err) {
      stack.status = 'error';
      stack.error = err.message;
      this.log(stack, `ERROR: ${err.message}`);
      store.audit('system', 'stack.deploy_failed', `${stack.name}: ${err.message}`);
    }
  }

  async action(stack, action) {
    if (!['stop', 'start', 'restart', 'down'].includes(action)) throw new HttpError(400, 'Unknown action.');
    this.lock(stack);
    try {
      stack.log = stack.log || [];
      await this.execute(stack, action);
      stack.status = action === 'stop' ? 'stopped' : action === 'down' ? 'down' : 'deployed';
      stack.error = '';
    } catch (err) {
      stack.error = err.message;
      this.log(stack, `ERROR: ${err.message}`);
      throw new HttpError(err.status === 502 ? 502 : 500, err.message);
    } finally {
      this.busy.delete(stack.id);
      this.svc.store.save();
    }
  }

  async remove(stack, { removeVolumes = false, actor } = {}) {
    this.lock(stack);
    try {
      stack.log = stack.log || [];
      const ignoreErrors = stack.status === 'error' || stack.status === 'created';
      try {
        await this.execute(stack, 'remove', { removeVolumes, ignoreErrors });
      } catch (err) {
        throw new HttpError(err.status === 502 ? 502 : 500, `Could not stop stack: ${err.message}`);
      }
      try {
        await this.unpublish(stack);
      } catch (err) {
        this.svc.store.audit(actor, 'stack.unpublish_failed', `${stack.name}: ${err.message}`);
      }
      fs.rmSync(this.dir(stack), { recursive: true, force: true });
      const idx = this.stacks.indexOf(stack);
      if (idx >= 0) this.stacks.splice(idx, 1);
      this.svc.store.audit(actor, 'stack.removed', stack.name);
    } finally {
      this.busy.delete(stack.id);
      this.svc.store.save();
    }
  }

  /**
   * Stops managing a stack without touching its containers, volumes, tunnel routes
   * or files (relative bind mounts may still live in the stack folder).
   */
  release(stack, { actor } = {}) {
    const idx = this.stacks.indexOf(stack);
    if (idx >= 0) this.stacks.splice(idx, 1);
    this.svc.store.audit(actor, 'stack.released', stack.name);
    this.svc.store.save();
  }

  composeText(stack) {
    if (stack.source !== 'git') return stack.compose || '';
    if (stackEnvId(stack) !== 'local') return stack.composeCache || '';
    const file = path.resolve(this.dir(stack), 'repo', safeRelativePath(stack.git.composePath));
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  }
}
