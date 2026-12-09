import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { createMockDocker, createMockGithub, createMockCloudflare, listen } from '../server/mock/services.js';
import { totpAt, totpCounter } from '../server/lib/security.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Boots mock upstreams + a fresh app instance on random ports. */
export async function startTestEnv() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockelement-test-'));
  const docker = createMockDocker();
  const github = createMockGithub();
  const cloudflare = createMockCloudflare();
  const dPort = await listen(docker.server);
  const gPort = await listen(github.server);
  const cPort = await listen(cloudflare.server);
  const app = createApp({
    dataDir,
    port: 0,
    host: '127.0.0.1',
    webDir: path.join(dataDir, 'no-web'),
    dockerHost: `tcp://127.0.0.1:${dPort}`,
    dockerCli: path.join(ROOT, 'scripts', 'mock-docker-cli.mjs'),
    gitBin: path.join(ROOT, 'scripts', 'mock-git.mjs'),
    githubApi: `http://127.0.0.1:${gPort}`,
    githubWeb: `http://127.0.0.1:${gPort}`,
    cloudflareApi: `http://127.0.0.1:${cPort}`,
    appSecret: 'test-secret',
    pollTickMs: 3600000,
    build: { version: '0.1.0', buildId: 'test-build', buildTime: new Date().toISOString() },
  });
  const addr = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}`;
  return {
    app,
    base,
    docker,
    github,
    cloudflare,
    githubBase: `http://127.0.0.1:${gPort}`,
    client: () => new Client(base),
    async close() {
      await app.close();
      for (const m of [docker, github, cloudflare]) m.server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export class Client {
  constructor(base) {
    this.base = base;
    this.cookie = '';
  }
  async req(method, p, body, headers = {}) {
    const res = await fetch(this.base + p, {
      method,
      redirect: 'manual',
      headers: {
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(method !== 'GET' ? { 'X-Requested-With': 'DockElement' } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const [pair] = c.split(';');
      if (pair.startsWith('de_sid=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    const text = await res.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch { /* not json */ }
    return { status: res.status, data, headers: res.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b = {}) { return this.req('POST', p, b); }
  put(p, b = {}) { return this.req('PUT', p, b); }
  patch(p, b = {}) { return this.req('PATCH', p, b); }
  del(p) { return this.req('DELETE', p); }
}

export const currentTotp = (secret) => totpAt(secret, totpCounter());

export async function waitFor(fn, { timeout = 15000, interval = 100 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, interval));
  }
}

/** Registers the first (admin) user and returns its client. */
export async function adminClient(env) {
  const c = env.client();
  const r = await c.post('/api/auth/register', { username: 'admin', password: 'admin-pass-123' });
  if (r.status !== 200) throw new Error(`register failed ${JSON.stringify(r.data)}`);
  return c;
}
