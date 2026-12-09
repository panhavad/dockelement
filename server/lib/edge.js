import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { safeEqual, seal } from './security.js';

export const EDGE_PREFIX = '/edge/v1';
const MAX_SKEW_MS = 5 * 60 * 1000;

/** Key used to encrypt secrets (git token, stack env) inside job payloads. */
export function edgeSecretKey(edgeKey) {
  return crypto.createHash('sha256').update(`dockelement-edge-secrets:${edgeKey}`).digest();
}

/** HMAC-SHA256 over timestamp, method, path+query and body hash. */
export function edgeSignature(edgeKey, ts, method, pathQuery, body) {
  const bodyHash = crypto.createHash('sha256').update(body || '').digest('hex');
  return crypto.createHmac('sha256', edgeKey).update(`${ts}\n${String(method).toUpperCase()}\n${pathQuery}\n${bodyHash}`).digest('hex');
}

export function verifyEdgeRequest(edgeKey, headers, method, pathQuery, body, now = Date.now()) {
  const ts = Number(headers['x-edge-timestamp']);
  const sig = String(headers['x-edge-signature'] || '');
  if (!ts || Math.abs(now - ts) > MAX_SKEW_MS || !/^[0-9a-f]{64}$/.test(sig)) return false;
  return safeEqual(edgeSignature(edgeKey, String(ts), method, pathQuery, body), sig);
}

export class EdgeUnavailableError extends HttpError {
  constructor(name, detail) {
    super(502, `Edge environment "${name}" is not reachable (${detail}).`);
  }
}

/**
 * Client for one edge agent. `docker` mimics the local Docker client so the
 * rest of the server does not care where the engine lives.
 */
export function createEdgeClient({ name, url, key, access, pollMs = 1000 }) {
  const base = String(url).replace(/\/+$/, '');

  async function request(method, pathQuery, { body, raw = false, timeout = 30000 } = {}) {
    const payload = body === undefined || body === null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const ts = String(Date.now());
    const headers = {
      'User-Agent': 'DockElement',
      'X-Edge-Timestamp': ts,
      'X-Edge-Signature': edgeSignature(key, ts, method, pathQuery, payload || ''),
    };
    if (payload) headers['Content-Type'] = 'application/json';
    if (access && access.clientId) {
      headers['CF-Access-Client-Id'] = access.clientId;
      headers['CF-Access-Client-Secret'] = access.clientSecret || '';
    }
    let res;
    try {
      res = await fetch(base + pathQuery, { method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    } catch (err) {
      throw new EdgeUnavailableError(name, err.cause && err.cause.code ? err.cause.code : err.name === 'TimeoutError' ? 'timeout' : err.message);
    }
    if (res.status >= 300 && res.status < 400) throw new EdgeUnavailableError(name, 'redirected - check the URL or the Cloudflare Access service token');
    const buf = Buffer.from(await res.arrayBuffer());
    if (res.status === 401) throw new HttpError(502, `Edge environment "${name}" rejected the request: the edge key does not match.`);
    let data = buf;
    if (!raw) {
      const text = buf.toString('utf8');
      data = text;
      if ((res.headers.get('content-type') || '').includes('json') && text) {
        try {
          data = JSON.parse(text);
        } catch { /* keep text */ }
      }
    }
    return { status: res.status, headers: Object.fromEntries(res.headers), data };
  }

  const docker = {
    host: base,
    request(method, apiPath, { query, body, raw, timeout } = {}) {
      const qs = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null)).toString() : '';
      return request(method, `${EDGE_PREFIX}/docker${apiPath}${qs ? `?${qs}` : ''}`, { body, raw, timeout });
    },
    async ping() {
      try {
        return (await docker.request('GET', '/_ping', { timeout: 5000 })).status === 200;
      } catch {
        return false;
      }
    },
  };

  return {
    docker,
    request,
    async info() {
      const r = await request('GET', `${EDGE_PREFIX}/info`, { timeout: 10000 });
      if (r.status !== 200 || !r.data || r.data.agent !== 'dockelement-edge') throw new EdgeUnavailableError(name, `unexpected response ${r.status} - is this a DockElement edge agent?`);
      return r.data;
    },
    /** Runs a stack operation on the agent, streaming its log lines to `onLog`. */
    async runJob(spec, onLog = () => {}) {
      const { gitAuth, env, ...rest } = spec;
      const secretsEnc = seal(edgeSecretKey(key), JSON.stringify({ gitAuth: gitAuth || null, env: env || [] }));
      const start = await request('POST', `${EDGE_PREFIX}/jobs`, { body: { spec: rest, secretsEnc } });
      if (start.status !== 202) throw new HttpError(start.status === 409 ? 409 : 502, (start.data && start.data.error) || `Edge agent refused the job (${start.status}).`);
      const id = start.data.jobId;
      const deadline = Date.now() + 45 * 60 * 1000;
      let since = 0;
      let failures = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, pollMs));
        let j;
        try {
          j = await request('GET', `${EDGE_PREFIX}/jobs/${encodeURIComponent(id)}?since=${since}`);
          failures = 0;
        } catch (err) {
          if (++failures >= 10) throw err;
          continue;
        }
        if (j.status === 404) throw new Error('The edge agent lost the job (was it restarted?).');
        if (j.status !== 200) throw new Error(`Edge agent error ${j.status}.`);
        for (const line of j.data.log || []) onLog(line);
        since = j.data.next;
        if (j.data.status === 'done') return j.data.result || {};
        if (j.data.status === 'error') throw new Error(j.data.error || 'Edge job failed.');
        if (Date.now() > deadline) throw new Error('Edge job timed out.');
      }
    },
  };
}
