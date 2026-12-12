import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { runCommand, childEnv } from './proc.js';
import { syncRepo } from './git.js';
import { HttpError } from './http.js';
import { dockerErrorMessage } from './docker.js';

/*
 * Executes compose operations for one stack on the Docker host this process
 * runs on. Used directly by the main server for the local environment and by
 * the edge agent for remote environments, so both behave identically.
 */

export const STACK_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
export const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const NETWORK_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const OPS = ['deploy', 'create', 'stop', 'start', 'restart', 'down', 'remove'];

export function parseCompose(text) {
  if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'Compose file is empty.');
  if (text.length > 512 * 1024) throw new HttpError(400, 'Compose file is too large.');
  let doc;
  try {
    doc = YAML.parse(text, { maxAliasCount: 100 });
  } catch (err) {
    throw new HttpError(400, `Invalid YAML: ${err.message.split('\n')[0]}`);
  }
  if (!doc || typeof doc !== 'object' || !doc.services || typeof doc.services !== 'object' || Array.isArray(doc.services)) {
    throw new HttpError(400, 'Compose file must define a "services" mapping.');
  }
  return doc;
}

/** Compose override that attaches `service` to the external tunnel network. */
export function buildTunnelOverride(doc, service, network) {
  const def = doc.services[service];
  if (!def) throw new HttpError(400, `Service "${service}" does not exist in the compose file.`);
  if (def.network_mode) throw new HttpError(400, `Service "${service}" uses network_mode and cannot join the tunnel network.`);
  const networks = def.networks ? { [network]: {} } : { default: {}, [network]: {} };
  return {
    services: { [service]: { networks } },
    networks: { [network]: { external: true, name: network } },
  };
}

export function safeRelativePath(p) {
  if (typeof p !== 'string' || !p.trim()) throw new HttpError(400, 'Compose path is required.');
  const clean = p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (clean.startsWith('/') || clean.split('/').includes('..') || /^[a-zA-Z]:/.test(clean)) throw new HttpError(400, 'Compose path must be relative to the repository root.');
  return clean;
}

export function validateSpec(spec) {
  if (!spec || typeof spec !== 'object') throw new HttpError(400, 'Invalid stack specification.');
  if (!OPS.includes(spec.op)) throw new HttpError(400, 'Unknown stack operation.');
  if (!ID_RE.test(spec.id || '')) throw new HttpError(400, 'Invalid stack id.');
  if (!STACK_NAME_RE.test(spec.name || '')) throw new HttpError(400, 'Invalid stack name.');
  if (!['editor', 'git'].includes(spec.source)) throw new HttpError(400, 'Invalid stack source.');
  if (spec.source === 'git') {
    if (!spec.git || !spec.git.url || !spec.git.branch) throw new HttpError(400, 'Git source is incomplete.');
    safeRelativePath(spec.git.composePath);
  }
  for (const e of spec.env || []) if (!ENV_KEY_RE.test(e.key || '')) throw new HttpError(400, `Invalid environment variable name "${e.key}".`);
  if (spec.tunnel && (!NETWORK_RE.test(spec.tunnel.network || '') || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(spec.tunnel.service || ''))) {
    throw new HttpError(400, 'Invalid tunnel settings.');
  }
  return spec;
}

async function materialize(cfg, spec, dir, log, fetch) {
  let composeFile;
  let commit = null;
  if (spec.source === 'git') {
    const repoDir = path.join(dir, 'repo');
    composeFile = path.resolve(repoDir, safeRelativePath(spec.git.composePath));
    if (!composeFile.startsWith(path.resolve(repoDir) + path.sep)) throw new HttpError(400, 'Compose path escapes the repository.');
    if (fetch || !fs.existsSync(composeFile)) {
      commit = await syncRepo(cfg, { url: spec.git.url, branch: spec.git.branch, auth: spec.gitAuth || null, dir: repoDir, log });
    }
    if (!fs.existsSync(composeFile)) throw new HttpError(400, `Compose file "${spec.git.composePath}" not found in repository.`);
  } else {
    composeFile = path.join(dir, 'docker-compose.yml');
    if (fetch || !fs.existsSync(composeFile)) fs.writeFileSync(composeFile, spec.compose || '');
  }
  const composeText = fs.readFileSync(composeFile, 'utf8');
  const doc = parseCompose(composeText);
  const files = [composeFile];
  const overrideFile = path.join(dir, 'dockelement.override.yml');
  if (spec.tunnel) {
    fs.writeFileSync(overrideFile, YAML.stringify(buildTunnelOverride(doc, spec.tunnel.service, spec.tunnel.network)));
    files.push(overrideFile);
  } else if (fs.existsSync(overrideFile)) fs.rmSync(overrideFile);
  return { doc, files, projectDir: path.dirname(composeFile), commit, composeText };
}

async function compose(cfg, spec, files, projectDir, args, log) {
  const envVars = Object.fromEntries((spec.env || []).map((e) => [e.key, String(e.value ?? '')]));
  const full = ['compose', '-p', spec.name, '--project-directory', projectDir, ...files.flatMap((f) => ['-f', f]), ...args];
  log(`$ docker compose ${args.join(' ')}`);
  const r = await runCommand(cfg.dockerCli, full, { cwd: projectDir, env: childEnv(cfg, envVars), onLine: log });
  if (r.code !== 0) throw new Error(`docker compose ${args[0]} failed (exit ${r.code}).`);
}

export async function ensureNetwork(docker, name) {
  const r = await docker.request('GET', `/networks/${encodeURIComponent(name)}`);
  if (r.status === 200) return;
  const c = await docker.request('POST', '/networks/create', { body: { Name: name, Driver: 'bridge', Labels: { 'dockelement.managed': 'true' } } });
  if (c.status >= 300) throw new Error(`Could not create network ${name}: ${dockerErrorMessage(c)}`);
}

/** Returns { commit, composeText }. Throws on failure; progress goes to `log`. */
export async function runStackOp(cfg, docker, spec, log = () => {}) {
  validateSpec(spec);
  const dir = path.join(cfg.dataDir, 'stacks', spec.id);
  fs.mkdirSync(dir, { recursive: true });

  if (spec.op === 'deploy' || spec.op === 'create') {
    const m = await materialize(cfg, spec, dir, log, true);
    if (spec.tunnel) await ensureNetwork(docker, spec.tunnel.network);
    const hasBuild = Object.values(m.doc.services).some((s) => s && s.build);
    // `create` makes containers, networks and volumes without starting anything (used by migration)
    const args = spec.op === 'create' ? ['up', '--no-start', '--remove-orphans'] : ['up', '-d', '--remove-orphans'];
    if (spec.pull) args.push('--pull', 'always');
    if (hasBuild) args.push('--build');
    await compose(cfg, spec, m.files, m.projectDir, args, log);
    return { commit: m.commit, composeText: m.composeText };
  }

  const map = { stop: ['stop'], start: ['start'], restart: ['restart'], down: ['down', '--remove-orphans', ...(spec.removeVolumes ? ['-v'] : [])], remove: ['down', '--remove-orphans', ...(spec.removeVolumes ? ['-v'] : [])] };
  let composeText = '';
  try {
    const m = await materialize(cfg, spec, dir, log, false);
    composeText = m.composeText;
    await compose(cfg, spec, m.files, m.projectDir, map[spec.op], log);
  } catch (err) {
    if (spec.op !== 'remove' || !spec.ignoreErrors) throw err;
    log(`Warning: ${err.message}`);
  }
  if (spec.op === 'remove') fs.rmSync(dir, { recursive: true, force: true });
  return { commit: null, composeText };
}
