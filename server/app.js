import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { Store } from './lib/store.js';
import { Router, HttpError, parseCookies, readBody, sendJson, securityHeaders, serveStatic } from './lib/http.js';
import { loadMasterKey, seal, unseal } from './lib/security.js';
import { createDockerClient } from './lib/docker.js';
import { StackService } from './lib/stacks.js';
import { Poller } from './lib/poller.js';
import { EnvService } from './lib/environments.js';
import { MigrationService } from './lib/migrate.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerDockerRoutes } from './routes/docker.js';
import { registerStackRoutes } from './routes/stacks.js';
import { registerSourceRoutes } from './routes/sources.js';
import { registerEnvironmentRoutes } from './routes/environments.js';

export function createApp(overrides = {}) {
  const cfg = loadConfig(overrides);
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const store = new Store(path.join(cfg.dataDir, 'db.json'));
  const key = loadMasterKey(cfg.dataDir, cfg.appSecret);
  const svc = {
    cfg,
    store,
    docker: createDockerClient(cfg.dockerHost),
    seal: (v) => seal(key, v),
    unseal: (v) => unseal(key, v),
  };
  svc.stacks = new StackService(svc);
  svc.poller = new Poller(svc);
  svc.envs = new EnvService(svc);
  svc.migrations = new MigrationService(svc);

  // Stacks interrupted by a restart must not stay "deploying"/"migrating" forever.
  for (const s of store.data.stacks) {
    if (s.status === 'deploying') s.status = 'error';
    if (s.status === 'migrating') {
      s.status = 'error';
      s.error = 'DockElement restarted during a migration. Check both environments, then redeploy the stack where it should run.';
    }
  }

  const router = new Router();
  registerAuthRoutes(router, svc);
  registerAdminRoutes(router, svc);
  registerDockerRoutes(router, svc);
  registerStackRoutes(router, svc);
  registerSourceRoutes(router, svc);
  registerEnvironmentRoutes(router, svc);

  async function handleApi(req, res, url) {
    const match = router.match(req.method, url.pathname);
    if (!match) return sendJson(res, 404, { error: 'Not found.' });
    if (match.methodNotAllowed) return sendJson(res, 405, { error: 'Method not allowed.' });

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const secure = !!req.socket.encrypted || (cfg.trustProxy && forwardedProto === 'https');
    const host = (cfg.trustProxy && req.headers['x-forwarded-host']) || req.headers.host || 'localhost';
    const ip = (cfg.trustProxy && (req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim())) || req.socket.remoteAddress || '';
    const cookiesOut = [];
    const ctx = {
      req,
      res,
      svc,
      method: req.method,
      path: url.pathname,
      params: match.params,
      query: Object.fromEntries(url.searchParams),
      cookies: parseCookies(req.headers.cookie),
      ip,
      secure,
      origin: cfg.publicUrl || `${secure ? 'https' : 'http'}://${host}`,
      status: 200,
      body: null,
      setCookie: (c) => cookiesOut.push(c),
      redirect: (location) => {
        res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...(cookiesOut.length ? { 'Set-Cookie': cookiesOut } : {}) });
        res.end();
      },
    };

    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    // CSRF defence: browsers cannot add custom headers to cross-site requests without a CORS preflight (which we never grant).
    if (mutating && !url.pathname.startsWith('/api/webhooks/') && req.headers['x-requested-with'] !== 'DockElement') {
      return sendJson(res, 403, { error: 'Missing anti-CSRF header.' });
    }
    if (mutating) {
      const buf = await readBody(req);
      if (buf.length) {
        if (!String(req.headers['content-type'] || '').includes('application/json')) {
          if (!url.pathname.startsWith('/api/webhooks/')) return sendJson(res, 415, { error: 'Content-Type must be application/json.' });
        } else {
          try {
            ctx.body = JSON.parse(buf.toString('utf8'));
          } catch {
            return sendJson(res, 400, { error: 'Invalid JSON body.' });
          }
        }
      }
    }

    let result;
    for (const handler of match.route.handlers) {
      result = await handler(ctx);
      if (res.writableEnded) return undefined;
    }
    store.save();
    return sendJson(res, ctx.status, result ?? { ok: true }, cookiesOut.length ? { 'Set-Cookie': cookiesOut } : {});
  }

  async function handler(req, res) {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return sendJson(res, 400, { error: 'Bad request.' });
    }
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
      if (serveStatic(cfg.webDir, req, res, url.pathname)) return undefined;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fs.existsSync(cfg.webDir) ? 'Not found' : 'Web client not built. Run "npm run build" or use "npm run dev".');
    } catch (err) {
      const status = err instanceof HttpError || (err.status && err.status >= 400 && err.status < 600) ? err.status : 500;
      if (status === 500) console.error('[api]', req.method, url.pathname, err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal server error.' : err.message, ...(err.extra || {}) });
      else res.end();
    }
    return undefined;
  }

  const server = http.createServer(handler);
  server.headersTimeout = 30000;
  server.requestTimeout = 0;

  return {
    cfg,
    svc,
    store,
    server,
    listen(port = cfg.port, host = cfg.host) {
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          svc.poller.start();
          svc.envs.start();
          resolve(server.address());
        });
      });
    },
    async close() {
      svc.poller.stop();
      svc.envs.stop();
      await new Promise((r) => server.close(() => r()));
      store.flush();
    },
  };
}
