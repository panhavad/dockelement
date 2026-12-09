import fs from 'node:fs';
import path from 'node:path';
import { runCommand, childEnv } from './proc.js';

function authArgs(auth) {
  if (!auth || !auth.token) return [];
  const basic = Buffer.from(`${auth.username || 'x-access-token'}:${auth.token}`).toString('base64');
  return ['-c', `http.extraHeader=Authorization: Basic ${basic}`];
}

function redact(text, auth) {
  let out = String(text || '');
  if (auth && auth.token) out = out.split(auth.token).join('***');
  return out.replace(/Authorization: Basic [A-Za-z0-9+/=]+/g, 'Authorization: Basic ***');
}

export function validateGitUrl(url, { allowHttp = false } = {}) {
  const re = allowHttp ? /^https?:\/\/[^\s'"`;|&$<>]+$/ : /^https:\/\/[^\s'"`;|&$<>]+$/;
  if (typeof url !== 'string' || !re.test(url)) throw new Error('Repository URL must be an https:// URL.');
  if (/^https?:\/\/[^/]*@/.test(url)) throw new Error('Do not embed credentials in the repository URL; connect an account instead.');
  return url;
}

const trusted = (cfg, url) => typeof url === 'string' && url.startsWith(`${cfg.githubWeb}/`);

export function validateBranch(branch) {
  if (typeof branch !== 'string' || !/^[A-Za-z0-9._\/-]{1,200}$/.test(branch) || branch.includes('..') || branch.startsWith('-')) {
    throw new Error('Invalid branch name.');
  }
  return branch;
}

/** Returns the commit SHA of a remote branch without cloning. */
export async function remoteHead(cfg, { url, branch, auth }) {
  validateGitUrl(url, { allowHttp: trusted(cfg, url) });
  validateBranch(branch);
  const r = await runCommand(cfg.gitBin, [...authArgs(auth), 'ls-remote', '--', url, `refs/heads/${branch}`], { env: childEnv(cfg), timeout: 60000 });
  if (r.code !== 0) throw new Error(`git ls-remote failed: ${redact(r.output, auth).trim()}`);
  const sha = r.output.trim().split(/\s+/)[0];
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error(`Branch "${branch}" not found.`);
  return sha;
}

/** Clones or fast-forwards `dir` to the tip of `branch`. Untracked files (bind-mount data) are preserved. */
export async function syncRepo(cfg, { url, branch, auth, dir, log = () => {} }) {
  validateGitUrl(url, { allowHttp: trusted(cfg, url) });
  validateBranch(branch);
  const env = childEnv(cfg);
  const run = async (args, cwd) => {
    const r = await runCommand(cfg.gitBin, [...authArgs(auth), ...args], { cwd, env, timeout: 5 * 60 * 1000 });
    const out = redact(r.output, auth).trim();
    if (out) log(out);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${out.split('\n').slice(-3).join(' ')}`);
    return out;
  };
  if (fs.existsSync(path.join(dir, '.git'))) {
    log(`Fetching ${branch}...`);
    await run(['fetch', '--depth', '1', 'origin', `refs/heads/${branch}`], dir);
    await run(['reset', '--hard', 'FETCH_HEAD'], dir);
  } else {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.rmSync(dir, { recursive: true, force: true });
    log(`Cloning ${url} (${branch})...`);
    await run(['clone', '--depth', '1', '--single-branch', '--branch', branch, '--', url, dir], path.dirname(dir));
  }
  const sha = (await runCommand(cfg.gitBin, ['rev-parse', 'HEAD'], { cwd: dir, env })).output.trim();
  return sha;
}
