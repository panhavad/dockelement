#!/usr/bin/env node
// Local development: API server (node --watch) + Vite dev server. `--mock` adds mock Docker/GitHub/Cloudflare.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mock = process.argv.includes('--mock');
const API_PORT = Number(process.env.API_PORT || 4180);
const WEB_PORT = Number(process.env.WEB_PORT || 5200);

const env = { ...process.env, PORT: String(API_PORT), HOST: '127.0.0.1', DATA_DIR: process.env.DATA_DIR || path.join(root, mock ? 'data-mock' : 'data-dev') };

if (mock) {
  const { startMocks, MOCK_PORTS } = await import('./mock-services.mjs');
  await startMocks();
  Object.assign(env, {
    MOCK_MODE: '1',
    DOCKER_HOST: `tcp://127.0.0.1:${MOCK_PORTS.docker}`,
    DOCKER_CLI: path.join(root, 'scripts', 'mock-docker-cli.mjs'),
    GIT_BIN: path.join(root, 'scripts', 'mock-git.mjs'),
    GITHUB_API_BASE: `http://127.0.0.1:${MOCK_PORTS.github}`,
    GITHUB_WEB_BASE: `http://127.0.0.1:${MOCK_PORTS.github}`,
    CLOUDFLARE_API_BASE: `http://127.0.0.1:${MOCK_PORTS.cloudflare}`,
    POLL_TICK_MS: '5000',
  });
  console.log('[dev] mock Docker/GitHub/Cloudflare services started');
}

const children = [
  spawn(process.execPath, ['--watch-path=server', 'server/index.js'], { cwd: root, env, stdio: 'inherit' }),
  spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(WEB_PORT), '--strictPort'], {
    cwd: root,
    env: { ...env, API_PORT: String(API_PORT) },
    stdio: 'inherit',
  }),
];
console.log(`[dev] open http://localhost:${WEB_PORT}`);

const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', (code) => code && console.error(`[dev] child exited with ${code}`));
