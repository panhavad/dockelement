import posix from 'node:path/posix';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpError, badRequest } from './http.js';
import { LOCAL_ENV } from './environments.js';
import { TarManifest, compareManifests } from './tar.js';
import { dockerErrorMessage, isDirMode } from './docker.js';
import { stackEnvId } from './stacks.js';

/*
 * Moves a stack to another environment without losing data:
 *   1. stop the stack on the source so its data cannot change,
 *   2. `compose up --no-start` on the target, so compose itself creates the
 *      volumes, bind-mount folders and containers there,
 *   3. copy every volume / bind mount (matched by service + container path)
 *      through never-started helper containers using the Docker archive API,
 *   4. verify each copy file by file (type, size, owner, mode, SHA-256),
 *   5. deploy on the target, switch the Cloudflare route + DNS to the target's
 *      tunnel and remove the route from the previous tunnel,
 *   6. remove the containers on the source (data is kept unless asked).
 * Any failure before the switch completes rolls everything back and restarts
 * the stack on the source.
 */

const L = { project: 'com.docker.compose.project', service: 'com.docker.compose.service', number: 'com.docker.compose.container-number', oneoff: 'com.docker.compose.oneoff' };
const HELPER_LABEL = 'dockelement.migrate';
const SRC_ROOT = '/dockelement-migrate/src';
const DST_ROOT = '/dockelement-migrate/dst';
const SKIP_BIND = [/^\/(var\/)?run\/docker\.sock$/, /^\/(proc|sys|dev)(\/|$)/, /^\/etc\/(localtime|timezone|hostname|hosts|resolv\.conf)$/, /^\/run\/(dbus|systemd|udev)(\/|$)/, /^\/$/];
const SAFE_BASE = /^[A-Za-z0-9._-]{1,200}$/;

export function formatBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

async function json(docker, method, apiPath, opts) {
  const r = await docker.request(method, apiPath, opts);
  if (r.status >= 300) throw new HttpError(r.status === 404 ? 404 : 502, dockerErrorMessage(r));
  return r.data;
}

export async function projectContainers(docker, project) {
  const list = await json(docker, 'GET', '/containers/json', { query: { all: 1 } });
  return list.filter((c) => (c.Labels || {})[L.project] === project && !/^true$/i.test((c.Labels || {})[L.oneoff] || ''));
}

const inspectAll = (docker, list) => Promise.all(list.map((c) => json(docker, 'GET', `/containers/${encodeURIComponent(c.Id)}/json`)));
const labelsOf = (c) => (c.Config && c.Config.Labels) || {};
const mountKey = (c, m) => `${labelsOf(c)[L.service] || ''}#${labelsOf(c)[L.number] || '1'}#${m.Destination}`;
const identity = (m) => (m.Type === 'volume' ? `volume:${m.Name}` : `bind:${m.Source}`);

function describe(c, m) {
  const svc = labelsOf(c)[L.service] || c.Name;
  const what = m.Type === 'volume' ? (/^[0-9a-f]{64}$/.test(m.Name) ? 'anonymous volume' : `volume ${m.Name}`) : `bind mount ${m.Source}`;
  return `${what} (${svc}:${m.Destination})`;
}

function skipReason(m, volumeInfo) {
  if (!['volume', 'bind'].includes(m.Type)) return `${m.Type} mounts hold no persistent data`;
  if (m.Type === 'bind' && SKIP_BIND.some((re) => re.test(m.Source))) return 'host system path, provided by the target host itself';
  if (m.Type === 'volume' && volumeInfo && volumeInfo.Driver && volumeInfo.Driver !== 'local') return `uses the "${volumeInfo.Driver}" volume driver; the data lives outside the host`;
  if (m.Type === 'volume' && volumeInfo && volumeInfo.Options && volumeInfo.Options.type && /nfs|cifs|smb/i.test(volumeInfo.Options.type)) return `network share (${volumeInfo.Options.type}); the target mounts the same share`;
  return '';
}

export class MigrationService {
  constructor(svc) {
    this.svc = svc;
  }

  /** Tunnel switch for a migration: { hostname, current, next, source, needsChoice } or null. */
  tunnelPlan(stack, targetId, chosen) {
    const t = stack.tunnel;
    if (!t || !t.tunnelId || !t.hostname) return null;
    const assigned = this.svc.envs.tunnelOf(targetId);
    const next = chosen || assigned || null;
    return {
      hostname: t.hostname,
      current: { connectionId: t.connectionId, accountId: t.accountId, tunnelId: t.tunnelId, tunnelName: t.tunnelName || t.tunnelId },
      next,
      source: chosen ? 'manual' : assigned ? 'assigned' : null,
      needsChoice: !next,
      same: !!next && next.tunnelId === t.tunnelId,
    };
  }

  async volumeInfo(docker, mounts) {
    const out = {};
    for (const m of mounts) {
      if (m.Type !== 'volume' || out[m.Name]) continue;
      out[m.Name] = await json(docker, 'GET', `/volumes/${encodeURIComponent(m.Name)}`).catch(() => null);
    }
    return out;
  }

  /** Read-only preflight shown before a migration starts. */
  async plan(stack, targetId, { tunnel: chosen, replaceStale = false } = {}) {
    const { envs, store } = this.svc;
    const sourceId = stackEnvId(stack);
    if (!envs.exists(targetId)) throw new HttpError(404, 'Target environment not found.');
    const blockers = [];
    const warnings = [];
    const target = { id: targetId, name: envs.name(targetId), online: false };
    const source = { id: sourceId, name: envs.name(sourceId), online: false };
    if (targetId === sourceId) blockers.push(`The stack already runs on ${target.name}.`);
    if (this.svc.stacks.busy.has(stack.id)) blockers.push('Another operation is running for this stack.');
    if (store.data.stacks.some((s) => s.id !== stack.id && s.name === stack.name && stackEnvId(s) === targetId)) blockers.push(`A stack named "${stack.name}" already exists on ${target.name}.`);

    for (const side of [source, target]) {
      const env = envs.find(side.id);
      if (env) {
        const st = await envs.check(env);
        side.online = !!st.online && st.dockerReachable !== false;
        if (side.online && !(st.features || []).includes('migrate')) {
          side.online = false;
          blockers.push(`The edge agent on ${side.name} is outdated. Update it (pull the new image and recreate the agent) to move stacks.`);
        } else if (!side.online) blockers.push(`${side.name} is offline${st.error ? `: ${st.error}` : ''}.`);
      } else {
        side.online = await this.svc.docker.ping();
        if (!side.online) blockers.push(`The Docker engine of ${side.name} is not reachable.`);
      }
    }

    const data = [];
    if (source.online) {
      const docker = envs.docker(sourceId);
      const containers = await inspectAll(docker, await projectContainers(docker, stack.name));
      const vols = await this.volumeInfo(docker, containers.flatMap((c) => c.Mounts || []));
      const seen = new Set();
      for (const c of containers) {
        for (const m of c.Mounts || []) {
          const id = identity(m);
          if (seen.has(id)) continue;
          seen.add(id);
          const reason = skipReason(m, vols[m.Name]);
          data.push({
            service: labelsOf(c)[L.service] || '',
            destination: m.Destination,
            kind: m.Type === 'volume' ? (/^[0-9a-f]{64}$/.test(m.Name) ? 'anonymous' : 'volume') : m.Type,
            source: m.Type === 'volume' ? m.Name : m.Source,
            readOnly: m.RW === false,
            action: reason ? 'skip' : 'copy',
            note: reason,
          });
        }
      }
      if (!containers.length) warnings.push('The stack has no containers on the source. DockElement creates them (without starting) to locate its volumes, then copies them.');
      if (data.some((d) => d.kind === 'bind' && d.action === 'copy' && !d.source.includes(`/stacks/${stack.id}/`))) {
        warnings.push('Absolute bind-mount folders are copied to the same path on the target host. Existing files there are kept and overwritten when they have the same name.');
      }
    }
    let stale = [];
    let staleFolder = false;
    if (target.online) {
      const docker = envs.docker(targetId);
      const clash = await projectContainers(docker, stack.name);
      if (clash.length) blockers.push(`${target.name} already runs containers of a compose project named "${stack.name}". Remove or rename them first.`);
      const vols = await json(docker, 'GET', '/volumes');
      stale = (vols.Volumes || []).filter((v) => (v.Labels || {})[L.project] === stack.name).map((v) => v.Name);
      // a stack folder left by an earlier move may hold old bind-mount data; never merge into it
      staleFolder = await envs.stackFolderUsed(targetId, stack.id);
      const what = [...(stale.length ? [`volume(s) ${stale.join(', ')}`] : []), ...(staleFolder ? ['the stack folder'] : [])].join(' and ');
      if (what && !replaceStale) blockers.push(`${target.name} still has ${what} of "${stack.name}", for example the backup kept by an earlier move. Replace them or remove them first.`);
      else if (what) warnings.push(`The existing ${what} on ${target.name} are deleted before the copy.`);
    }

    const tunnel = this.tunnelPlan(stack, targetId, chosen);
    if (tunnel && tunnel.same) warnings.push(`The tunnel ${tunnel.current.tunnelName} is also assigned to ${target.name}; only its route target changes.`);
    return { stack: { id: stack.id, name: stack.name }, source, target, blockers, warnings, data, tunnel, stale, staleFolder };
  }

  /** Validates, locks the stack and starts the migration in the background. */
  async start(stack, { targetId, tunnel, rememberTunnel = false, removeSource = false, replaceStale = false, actor = 'system' }) {
    const plan = await this.plan(stack, targetId, { tunnel, replaceStale });
    if (plan.blockers.length) throw new HttpError(409, plan.blockers[0], { blockers: plan.blockers });
    if (plan.tunnel && plan.tunnel.needsChoice) throw new HttpError(400, `No Cloudflare tunnel is assigned to ${plan.target.name}. Choose the tunnel that serves stacks there.`, { needsTunnel: true });
    const { stacks, store } = this.svc;
    stacks.lock(stack);
    const before = stack.status;
    stack.status = 'migrating';
    stack.error = '';
    stack.log = [];
    stacks.log(stack, `Migration to ${plan.target.name} started by ${actor}`);
    store.audit(actor, 'stack.migration_started', `${stack.name}: ${plan.source.name} -> ${plan.target.name}`);
    store.save();
    const job = this.run(stack, plan, { before, rememberTunnel, removeSource, actor }).finally(() => {
      stacks.busy.delete(stack.id);
      store.save();
    });
    stack._job = job;
    return { plan, job };
  }

  async run(stack, plan, { before, rememberTunnel, removeSource, actor }) {
    const { envs, stacks, store } = this.svc;
    const log = (l) => {
      stacks.log(stack, l);
      store.save();
    };
    const sourceId = plan.source.id;
    const targetId = plan.target.id;
    const src = envs.docker(sourceId);
    const dst = envs.docker(targetId);
    const exec = (envId, op, extra) => envs.executor(envId).run(stacks.spec(stack, op, extra), (l) => stacks.log(stack, l));
    const oldTunnel = stack.tunnel ? { ...stack.tunnel } : null;
    const helpers = [];
    const state = { sourceStopped: false, sourceCreated: false, targetCreated: false, switched: false };
    try {
      await this.cleanupHelpers(src, stack.id);
      await this.cleanupHelpers(dst, stack.id);

      log(`[1/6] Preparing ${plan.source.name}`);
      let srcList = await projectContainers(src, stack.name);
      const wasRunning = srcList.some((c) => c.State === 'running' || c.State === 'restarting');
      if (!srcList.length) {
        log('No containers on the source; creating them without starting to locate the data');
        await exec(sourceId, 'create');
        state.sourceCreated = true;
        srcList = await projectContainers(src, stack.name);
      } else if (wasRunning) {
        log('Stopping the stack so its data cannot change during the copy');
        await exec(sourceId, 'stop');
        state.sourceStopped = true;
      }
      const srcIns = await inspectAll(src, srcList);

      if (plan.stale.length || plan.staleFolder) {
        log(`Deleting the previous copy on ${plan.target.name}${plan.stale.length ? `: ${plan.stale.join(', ')}` : ''}${plan.staleFolder ? ' (stack folder)' : ''}`);
        await exec(targetId, 'remove', { removeVolumes: true, ignoreErrors: true });
        for (const v of plan.stale) {
          const r = await dst.request('DELETE', `/volumes/${encodeURIComponent(v)}`);
          if (r.status >= 300 && r.status !== 404) throw new Error(`Could not delete volume ${v} on ${plan.target.name}: ${dockerErrorMessage(r)}`);
        }
      }

      log(`[2/6] Creating containers, networks and volumes on ${plan.target.name} (not started)`);
      state.targetCreated = true;
      await exec(targetId, 'create');
      const dstIns = await inspectAll(dst, await projectContainers(dst, stack.name));

      const copies = await this.pair(src, srcIns, dstIns, log);
      log(`[3/6] Copying ${copies.length} data location(s)`);
      let files = 0;
      let bytes = 0;
      for (const [i, item] of copies.entries()) {
        const r = await this.copy(item, src, dst, helpers, stack.id, (l) => log(`  (${i + 1}/${copies.length}) ${l}`));
        files += r.files;
        bytes += r.bytes;
      }
      log(`[4/6] All data verified: ${files} file(s), ${formatBytes(bytes)} identical on ${plan.target.name} (SHA-256)`);

      if (targetId === LOCAL_ENV) delete stack.envId;
      else stack.envId = targetId;
      if (oldTunnel && plan.tunnel) {
        const n = plan.tunnel.next;
        stack.tunnel = { ...oldTunnel, connectionId: n.connectionId, accountId: n.accountId, tunnelId: n.tunnelId, tunnelName: n.tunnelName || n.tunnelId };
        delete stack.tunnel.publishedAt;
        delete stack.tunnel.publishedService;
      }
      state.switched = true;
      log(`[5/6] Starting the stack on ${plan.target.name}${plan.tunnel ? ` and switching ${plan.tunnel.hostname} to tunnel ${stack.tunnel.tunnelName}` : ''}`);
      await stacks.runDeploy(stack, { pull: false });
      if (stack.status !== 'deployed') throw new Error(`Deployment on ${plan.target.name} failed: ${stack.error}`);
      stack.status = 'migrating';
      if (oldTunnel && oldTunnel.hostname && oldTunnel.tunnelId !== stack.tunnel.tunnelId) {
        try {
          await stacks.unpublish(stack, oldTunnel);
          log(`Removed ${oldTunnel.hostname} from the previous tunnel ${oldTunnel.tunnelName || oldTunnel.tunnelId}`);
        } catch (err) {
          log(`Warning: could not remove ${oldTunnel.hostname} from the previous tunnel: ${err.message}`);
        }
      }
      if (rememberTunnel && plan.tunnel && plan.tunnel.source === 'manual') {
        envs.setTunnel(targetId, plan.tunnel.next);
        log(`Tunnel ${plan.tunnel.next.tunnelName} is now assigned to ${plan.target.name}`);
      }

      log(`[6/6] Cleaning up ${plan.source.name}`);
      try {
        if (removeSource) {
          await exec(sourceId, 'remove', { removeVolumes: true, ignoreErrors: true });
          log('Removed the containers, volumes and files of the stack on the source');
        } else {
          await exec(sourceId, 'down');
          log('Removed the containers on the source; its volumes and files are kept as a backup');
        }
      } catch (err) {
        log(`Warning: cleanup on ${plan.source.name} failed: ${err.message}. Remove the leftover containers there manually.`);
      }
      stack.status = 'deployed';
      stack.error = '';
      stack.migratedAt = new Date().toISOString();
      log(`Migration finished: ${stack.name} now runs on ${plan.target.name}.`);
      store.audit(actor, 'stack.migrated', `${stack.name}: ${plan.source.name} -> ${plan.target.name}`);
    } catch (err) {
      log(`ERROR: ${err.message}`);
      log('Rolling back - the stack stays on the source');
      await this.rollback(stack, plan, { state, oldTunnel, exec, log, before });
      stack.status = 'error';
      stack.error = `Migration to ${plan.target.name} failed: ${err.message}`;
      store.audit(actor, 'stack.migration_failed', `${stack.name}: ${err.message}`);
    } finally {
      for (const h of helpers) await h.docker.request('DELETE', `/containers/${h.id}`, { query: { force: 1, v: 1 } }).catch(() => {});
      store.save();
    }
  }

  /** Matches source mounts to target mounts (same service, replica and container path). */
  async pair(src, srcIns, dstIns, log) {
    const dstByKey = new Map();
    for (const c of dstIns) for (const m of c.Mounts || []) dstByKey.set(mountKey(c, m), { m, image: c.Image });
    const vols = await this.volumeInfo(src, srcIns.flatMap((c) => c.Mounts || []));
    const copies = new Map();
    const missing = [];
    const skipped = new Set();
    for (const c of srcIns) {
      for (const m of c.Mounts || []) {
        const reason = skipReason(m, vols[m.Name]);
        if (reason) {
          if (!skipped.has(identity(m))) log(`Skipping ${describe(c, m)}: ${reason}`);
          skipped.add(identity(m));
          continue;
        }
        const d = dstByKey.get(mountKey(c, m));
        if (!d || !['volume', 'bind'].includes(d.m.Type)) {
          missing.push(describe(c, m));
          continue;
        }
        const key = identity(d.m);
        const prev = copies.get(key);
        if (prev && prev.srcId !== identity(m)) missing.push(`${describe(c, m)} (two sources map to one target)`);
        else if (!prev) copies.set(key, { label: describe(c, m), src: m, dst: d.m, srcImage: c.Image, dstImage: d.image, srcId: identity(m) });
      }
    }
    if (missing.length) throw new Error(`No matching location on the target for: ${missing.join(', ')}`);
    return [...copies.values()];
  }

  async helper(docker, image, binds, stackId, helpers) {
    const r = await docker.request('POST', '/containers/create', {
      body: { Image: image, Cmd: ['true'], Labels: { [HELPER_LABEL]: stackId }, NetworkDisabled: true, HostConfig: { Binds: binds, NetworkMode: 'none' } },
    });
    if (r.status >= 300) throw new Error(`Could not create a helper container: ${dockerErrorMessage(r)}`);
    helpers.push({ docker, id: r.data.Id });
    return r.data.Id;
  }

  async cleanupHelpers(docker, stackId) {
    const r = await docker.request('GET', '/containers/json', { query: { all: 1 } });
    for (const c of r.status === 200 ? r.data : []) {
      if ((c.Labels || {})[HELPER_LABEL] === stackId) await docker.request('DELETE', `/containers/${c.Id}`, { query: { force: 1, v: 1 } }).catch(() => {});
    }
  }

  async copy(item, src, dst, helpers, stackId, log) {
    const spec = (m) => (m.Type === 'volume' ? m.Name : m.Source);
    let srcHelper = await this.helper(src, item.srcImage, [`${spec(item.src)}:${SRC_ROOT}/data:ro`], stackId, helpers);
    const stat = await src.statPath(srcHelper, `${SRC_ROOT}/data`);
    if (!stat) throw new Error(`${item.label} does not exist on the source host.`);
    let base = 'data';
    let dstBinds = [`${spec(item.dst)}:${DST_ROOT}/data`];
    if (!isDirMode(stat.mode)) {
      // single file bind mount: extract next to it on the target under its own name
      base = posix.basename(item.dst.Source);
      if (item.dst.Type !== 'bind' || !SAFE_BASE.test(base)) throw new Error(`Cannot copy ${item.label}: unsupported file name.`);
      srcHelper = await this.helper(src, item.srcImage, [`${spec(item.src)}:${SRC_ROOT}/${base}:ro`], stackId, helpers);
      dstBinds = [`${posix.dirname(item.dst.Source)}:${DST_ROOT}`];
    }
    const dstHelper = await this.helper(dst, item.dstImage, dstBinds, stackId, helpers);

    log(`Copying ${item.label}`);
    const sent = new TarManifest();
    let streamErr = null;
    sent.on('error', (err) => {
      streamErr = streamErr || err;
    });
    const archive = await src.getArchive(srcHelper, `${SRC_ROOT}/${base}`);
    archive.on('error', (err) => sent.destroy(err));
    archive.pipe(sent);
    try {
      await dst.putArchive(dstHelper, DST_ROOT, sent);
    } catch (err) {
      archive.destroy();
      throw streamErr || err;
    }
    if (streamErr) throw streamErr;
    if (!sent.ended) throw new Error(`The archive of ${item.label} was incomplete.`);

    const got = new TarManifest();
    await pipeline(await dst.getArchive(dstHelper, `${DST_ROOT}/${base}`), got, new Writable({ write: (_c, _e, cb) => cb() }));
    const cmp = compareManifests(sent, got);
    if (!cmp.ok) throw new Error(`Verification failed for ${item.label}: ${cmp.problems.slice(0, 5).join('; ')}`);
    for (const w of cmp.warnings) log(`Note: ${w}`);
    log(`Verified ${sent.files} file(s), ${formatBytes(sent.bytes)}${cmp.extra ? ` (${cmp.extra} entries that already existed on the target were kept)` : ''}`);
    return { files: sent.files, bytes: sent.bytes };
  }

  async rollback(stack, plan, { state, oldTunnel, exec, log, before }) {
    const { stacks } = this.svc;
    const step = async (label, fn) => {
      try {
        await fn();
        log(`Rollback: ${label}`);
      } catch (err) {
        log(`Rollback warning (${label}): ${err.message}`);
      }
    };
    if (state.switched) {
      const current = stack.tunnel;
      if (oldTunnel && current && current.hostname && current.tunnelId !== oldTunnel.tunnelId) {
        await step(`removed ${current.hostname} from tunnel ${current.tunnelName}`, () => stacks.cloudflare(current).removeRoute(current.accountId, current.tunnelId, current.hostname));
      }
      if (plan.source.id === LOCAL_ENV) delete stack.envId;
      else stack.envId = plan.source.id;
      stack.tunnel = oldTunnel;
      if (oldTunnel && oldTunnel.hostname && oldTunnel.zoneId) {
        await step(`pointed ${oldTunnel.hostname} back to tunnel ${oldTunnel.tunnelName || oldTunnel.tunnelId}`, () => stacks.cloudflare(oldTunnel).ensureDns(oldTunnel.zoneId, oldTunnel.hostname, oldTunnel.tunnelId));
      }
    }
    if (state.targetCreated) await step(`removed the partial copy on ${plan.target.name}`, () => exec(plan.target.id, 'remove', { removeVolumes: true, ignoreErrors: true }));
    if (state.sourceStopped) await step(`restarted the stack on ${plan.source.name}`, () => exec(plan.source.id, 'start'));
    if (state.sourceCreated) await step(`removed the helper containers created on ${plan.source.name}`, () => exec(plan.source.id, 'down'));
    if (!state.sourceStopped && before === 'deployed') log('The stack was not running before the migration; it was left stopped.');
  }
}

export function validateTunnelChoice(svc, user, t) {
  if (!t) return null;
  const conn = svc.store.data.cloudflareAccounts.find((a) => a.id === t.connectionId);
  if (!conn) throw badRequest('Cloudflare connection not found.');
  if (conn.ownerId !== user.id && user.role !== 'admin') throw badRequest('You can only use your own Cloudflare connections.');
  if (!conn.accounts.some((a) => a.id === t.accountId)) throw badRequest('That Cloudflare account is not available on this connection.');
  if (typeof t.tunnelId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(t.tunnelId)) throw badRequest('Invalid tunnel.');
  return { connectionId: conn.id, accountId: t.accountId, tunnelId: t.tunnelId, tunnelName: String(t.tunnelName || t.tunnelId).slice(0, 100) };
}
