import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import { loadConfig, ROOT } from './config.js';
import { createDockerClient, DockerUnavailableError } from './lib/docker.js';
import { readBody, sendJson, HttpError } from './lib/http.js';
import { RateLimiter, unseal, newId } from './lib/security.js';
import { EDGE_PREFIX, UPLOAD_CHUNK, edgeSecretKey, verifyEdgeRequest } from './lib/edge.js';
import { PUBLIC_RULES, INTERNAL_RULES, isAllowed } from './lib/docker-rules.js';
import { runStackOp, validateSpec } from './lib/stack-runner.js';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const MAX_JOB_LOG = 3000;

/**
 * DockElement edge agent: runs next to a remote Docker engine and lets one
 * central DockElement manage it. Every request (except /ping) must carry an
 * HMAC signature made with the shared EDGE_KEY.
 */
export function createEdgeAgent(overrides = {}) {
  const cfg = loadConfig({ dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data-edge')), ...overrides });
  if (!cfg.edgeKey || cfg.edgeKey.length < 32) throw new Error('EDGE_KEY must be set to the key shown in DockElement (at least 32 characters).');
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const docker = createDockerClient(cfg.dockerHost);
  const secretKey = edgeSecretKey(cfg.edgeKey);
  const limiter = new RateLimiter({ limit: 30, windowMs: 5 * 60 * 1000 });
  const jobs = new Map();
  const uploads = new Map();
  const rules = [...PUBLIC_RULES, ...INTERNAL_RULES];

  async function info() {
    const out = { agent: 'dockelement-edge', version: cfg.version, features: ['migrate'], hostname: os.hostname(), platform: `${os.platform()} ${os.arch()}`, uptime: Math.round(process.uptime()), docker: { reachable: false } };
    try {
      const [v, i] = await Promise.all([docker.request('GET', '/version', { timeout: 5000 }), docker.request('GET', '/info', { timeout: 5000 })]);
      if (v.status === 200) {
        out.docker = {
          reachable: true,
          version: v.data.Version,
          containers: i.data && i.data.Containers,
          running: i.data && i.data.ContainersRunning,
          ncpu: i.data && i.data.NCPU,
          memTotal: i.data && i.data.MemTotal,
          name: i.data && i.data.Name,
        };
      }
    } catch { /* engine down: reported as unreachable */ }
    return out;
  }

  async function proxyDocker(req, res, url, body) {
    const apiPath = url.pathname.slice(`${EDGE_PREFIX}/docker`.length) || '/';
    if (!isAllowed(rules, req.method, apiPath)) return sendJson(res, 403, { message: 'This Docker operation is not permitted on the edge agent.' });
    let r;
    try {
      r = await docker.request(req.method, apiPath, {
        query: Object.fromEntries(url.searchParams),
        body: body.length ? body.toString('utf8') : undefined,
        raw: true,
        timeout: /\/images\/create$/.test(apiPath) ? 15 * 60 * 1000 : 120000,
      });
    } catch (err) {
      if (err instanceof DockerUnavailableError) return sendJson(res, 502, { message: 'Docker engine is not reachable on the edge host.' });
      throw err;
    }
    res.writeHead(r.status, { 'Content-Type': r.headers['content-type'] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    return res.end(r.data);
  }

  async function streamArchive(req, res, url) {
    const apiPath = url.pathname.slice(`${EDGE_PREFIX}/docker`.length);
    let r;
    try {
      r = await docker.stream(req.method, apiPath, { query: Object.fromEntries(url.searchParams) });
    } catch (err) {
      if (err instanceof DockerUnavailableError) return sendJson(res, 502, { message: 'Docker engine is not reachable on the edge host.' });
      throw err;
    }
    const headers = { 'Content-Type': r.headers['content-type'] || 'application/x-tar', 'Cache-Control': 'no-store' };
    if (r.headers['x-docker-container-path-stat']) headers['X-Docker-Container-Path-Stat'] = r.headers['x-docker-container-path-stat'];
    res.writeHead(r.status, headers);
    if (req.method === 'HEAD') {
      r.stream.resume();
      return res.end();
    }
    return pipeline(r.stream, res).catch(() => res.destroy());
  }

  // ---- chunked uploads (stack migration): chunks -> temp file -> PUT archive ----
  const uploadDir = path.join(cfg.dataDir, 'uploads');
  function newUpload() {
    for (const [k, u] of uploads) {
      if (u.status !== 'extracting' && Date.now() - u.touched > 6 * 3600000) {
        fs.rmSync(u.file, { force: true });
        uploads.delete(k);
      }
    }
    fs.mkdirSync(uploadDir, { recursive: true });
    const u = { id: newId(), size: 0, status: 'receiving', error: '', touched: Date.now() };
    u.file = path.join(uploadDir, `${u.id}.tar`);
    fs.writeFileSync(u.file, '');
    uploads.set(u.id, u);
    return u;
  }

  async function uploadRoute(req, res, url, body) {
    const m = /^\/edge\/v1\/uploads\/([A-Za-z0-9-]+)(\/commit)?$/.exec(url.pathname);
    const u = m && uploads.get(m[1]);
    if (!u) return sendJson(res, 404, { error: 'Upload not found.' });
    u.touched = Date.now();
    if (m[2] && req.method === 'POST') {
      let b;
      try {
        b = JSON.parse(body.toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { error: 'Invalid JSON.' });
      }
      if (u.status !== 'receiving') return sendJson(res, 409, { error: 'Upload was already committed.' });
      if (Number(b.size) !== u.size) return sendJson(res, 409, { error: `Upload is incomplete (${u.size} of ${b.size} bytes received).` });
      if (!isAllowed(rules, 'PUT', `/containers/${b.container}/archive`) || typeof b.path !== 'string' || !b.path.startsWith('/')) return sendJson(res, 400, { error: 'Invalid extraction target.' });
      u.status = 'extracting';
      docker
        .putArchive(b.container, b.path, fs.createReadStream(u.file))
        .then(() => {
          u.status = 'done';
        })
        .catch((err) => {
          u.status = 'error';
          u.error = err.message;
        })
        .finally(() => fs.rmSync(u.file, { force: true }));
      return sendJson(res, 202, { status: u.status });
    }
    if (m[2]) return sendJson(res, 404, { error: 'Not found.' });
    if (req.method === 'PUT') {
      if (u.status !== 'receiving') return sendJson(res, 409, { error: 'Upload was already committed.', size: u.size });
      if (Number(url.searchParams.get('offset')) !== u.size) return sendJson(res, 409, { error: 'Unexpected chunk offset.', size: u.size });
      await fs.promises.appendFile(u.file, body);
      u.size += body.length;
      return sendJson(res, 200, { size: u.size });
    }
    if (req.method === 'GET') return sendJson(res, 200, { status: u.status, size: u.size, error: u.error });
    if (req.method === 'DELETE') {
      if (u.status !== 'extracting') {
        fs.rmSync(u.file, { force: true });
        uploads.delete(u.id);
      }
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  function startJob(body) {
    let payload;
    try {
      payload = JSON.parse(body.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Invalid JSON.');
    }
    let secrets = { gitAuth: null, env: [] };
    if (payload.secretsEnc) {
      try {
        secrets = JSON.parse(unseal(secretKey, payload.secretsEnc));
      } catch {
        throw new HttpError(400, 'Could not decrypt job secrets.');
      }
    }
    const spec = validateSpec({ ...payload.spec, gitAuth: secrets.gitAuth, env: secrets.env || [] });
    for (const j of jobs.values()) if (j.stackId === spec.id && j.status === 'running') throw new HttpError(409, 'An operation is already running for this stack on the edge host.');
    for (const [k, j] of jobs) if (j.status !== 'running' && Date.now() - j.startedAt > 3600000) jobs.delete(k);
    const job = { id: newId(), stackId: spec.id, status: 'running', log: [], startedAt: Date.now(), result: null, error: '' };
    jobs.set(job.id, job);
    const log = (line) => {
      for (const l of String(line).split(/\r?\n/)) if (l.trim() && job.log.length < MAX_JOB_LOG) job.log.push(l);
    };
    runStackOp(cfg, docker, spec, log)
      .then((result) => {
        job.result = result;
        job.status = 'done';
      })
      .catch((err) => {
        job.error = err.message;
        job.status = 'error';
      });
    return job;
  }

  async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL(req.url, 'http://edge');
    const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
    try {
      if (!url.pathname.startsWith(`${EDGE_PREFIX}/`)) return sendJson(res, 404, { error: 'Not found.' });
      if (url.pathname === `${EDGE_PREFIX}/ping` && req.method === 'GET') return sendJson(res, 200, { ok: true, agent: 'dockelement-edge' });
      const isChunk = req.method === 'PUT' && /^\/edge\/v1\/uploads\/[A-Za-z0-9-]+$/.test(url.pathname);
      const body = await readBody(req, isChunk ? UPLOAD_CHUNK + 1024 * 1024 : 4 * 1024 * 1024);
      if (!verifyEdgeRequest(cfg.edgeKey, req.headers, req.method, req.url, body)) {
        if (limiter.hit(ip)) return sendJson(res, 429, { error: 'Too many invalid requests.' });
        return sendJson(res, 401, { error: 'Invalid or expired edge signature.' });
      }
      if (url.pathname === `${EDGE_PREFIX}/info` && req.method === 'GET') return sendJson(res, 200, await info());
      if (/^\/edge\/v1\/docker\/containers\/[^/]+\/archive$/.test(url.pathname) && ['GET', 'HEAD'].includes(req.method)) {
        if (!isAllowed(rules, req.method, url.pathname.slice(`${EDGE_PREFIX}/docker`.length))) return sendJson(res, 403, { message: 'This Docker operation is not permitted on the edge agent.' });
        return await streamArchive(req, res, url);
      }
      if (url.pathname.startsWith(`${EDGE_PREFIX}/docker/`)) return await proxyDocker(req, res, url, body);
      if (url.pathname === `${EDGE_PREFIX}/uploads` && req.method === 'POST') return sendJson(res, 201, { uploadId: newUpload().id });
      if (url.pathname.startsWith(`${EDGE_PREFIX}/uploads/`)) return await uploadRoute(req, res, url, body);
      const sm = /^\/edge\/v1\/stacks\/([A-Za-z0-9-]{8,64})$/.exec(url.pathname);
      if (sm && req.method === 'GET') {
        let entries = [];
        try {
          entries = fs.readdirSync(path.join(cfg.dataDir, 'stacks', sm[1]));
        } catch { /* no folder */ }
        return sendJson(res, 200, { used: entries.length > 0 });
      }
      if (url.pathname === `${EDGE_PREFIX}/jobs` && req.method === 'POST') return sendJson(res, 202, { jobId: startJob(body).id });
      const m = /^\/edge\/v1\/jobs\/([A-Za-z0-9-]+)$/.exec(url.pathname);
      if (m && req.method === 'GET') {
        const job = jobs.get(m[1]);
        if (!job) return sendJson(res, 404, { error: 'Job not found.' });
        const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
        return sendJson(res, 200, { status: job.status, log: job.log.slice(since), next: job.log.length, result: job.status === 'done' ? job.result : null, error: job.error });
      }
      return sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      if (status === 500) console.error('[edge]', req.method, url.pathname, err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal error.' : err.message });
      return undefined;
    }
  }

  const server = http.createServer(handler);
  return {
    cfg,
    server,
    jobs,
    listen(port = cfg.port, host = cfg.host) {
      return new Promise((resolve) => server.listen(port, host, () => resolve(server.address())));
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
