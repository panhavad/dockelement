import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function defaultDockerHost() {
  return process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
}

function readBuildInfo(webDir) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(webDir, 'build-info.json'), 'utf8'));
    if (info && info.buildId) return info;
  } catch { /* dev mode: no build yet */ }
  const now = new Date();
  return { version: pkg.version, buildId: `dev-${now.getTime()}`, buildTime: now.toISOString() };
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  const webDir = overrides.webDir || path.join(ROOT, 'web', 'dist');
  const cfg = {
    root: ROOT,
    version: pkg.version,
    port: Number(env.PORT || 80),
    host: env.HOST || '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
    webDir,
    dockerHost: env.DOCKER_HOST || defaultDockerHost(),
    dockerCli: env.DOCKER_CLI || 'docker',
    gitBin: env.GIT_BIN || 'git',
    githubApi: env.GITHUB_API_BASE || 'https://api.github.com',
    githubWeb: env.GITHUB_WEB_BASE || 'https://github.com',
    cloudflareApi: env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4',
    googleAuthUrl: env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    googleTokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    googleUserinfoUrl: env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo',
    appSecret: env.APP_SECRET || '',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    trustProxy: env.TRUST_PROXY !== '0',
    pollTickMs: Number(env.POLL_TICK_MS || 15000),
    edgeKey: env.EDGE_KEY || '',
    edgePollMs: Number(env.EDGE_POLL_MS || 1000),
    edgeHeartbeatMs: Number(env.EDGE_HEARTBEAT_MS || 30000),
    mockMode: env.MOCK_MODE === '1',
    sessionTtlMs: 7 * 24 * 3600 * 1000,
    ...overrides,
  };
  cfg.build = overrides.build || readBuildInfo(webDir);
  return cfg;
}
