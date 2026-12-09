import http from 'node:http';

/**
 * Minimal Docker Engine API client.
 * Supports unix:///path, npipe:////./pipe/name, tcp://host:port and http://host:port.
 */
export function createDockerClient(dockerHost) {
  const target = parseHost(dockerHost);

  function request(method, apiPath, { query, body, timeout = 30000, raw = false } = {}) {
    const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null)).toString()}` : '';
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          ...target,
          method,
          path: apiPath + qs,
          headers: {
            Host: 'docker',
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          },
          timeout,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            let data = buf;
            if (!raw) {
              const text = buf.toString('utf8');
              const ct = res.headers['content-type'] || '';
              if (ct.includes('json') && text) {
                try {
                  data = JSON.parse(text);
                } catch {
                  data = text;
                }
              } else data = text;
            }
            resolve({ status: res.statusCode, headers: res.headers, data });
          });
          res.on('error', reject);
        },
      );
      req.on('timeout', () => req.destroy(new Error(`Docker API timeout on ${method} ${apiPath}`)));
      req.on('error', (err) => reject(new DockerUnavailableError(err)));
      if (payload) req.write(payload);
      req.end();
    });
  }

  return {
    host: dockerHost,
    request,
    async ping() {
      try {
        const r = await request('GET', '/_ping', { timeout: 3000 });
        return r.status === 200;
      } catch {
        return false;
      }
    },
  };
}

export class DockerUnavailableError extends Error {
  constructor(cause) {
    super(`Docker engine is not reachable (${cause.code || cause.message}).`);
    this.status = 502;
    this.cause = cause;
  }
}

export function parseHost(dockerHost) {
  const h = String(dockerHost || '');
  if (h.startsWith('unix://')) return { socketPath: h.slice('unix://'.length) };
  if (h.startsWith('npipe://')) return { socketPath: h.slice('npipe://'.length).replace(/\//g, '\\') };
  const url = new URL(h.replace(/^tcp:\/\//, 'http://'));
  return { host: url.hostname, port: Number(url.port || 2375) };
}

/** Docker multiplexes stdout/stderr for non-TTY containers with 8-byte frame headers. */
export function demuxLogs(buf) {
  if (!Buffer.isBuffer(buf)) return String(buf || '');
  const looksMultiplexed = buf.length >= 8 && [0, 1, 2].includes(buf[0]) && buf[1] === 0 && buf[2] === 0 && buf[3] === 0;
  if (!looksMultiplexed) return buf.toString('utf8');
  let out = '';
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset + 4);
    out += buf.subarray(offset + 8, offset + 8 + size).toString('utf8');
    offset += 8 + size;
  }
  return out;
}

export function dockerErrorMessage(r) {
  if (!r) return 'Unknown Docker error';
  if (r.data && typeof r.data === 'object' && r.data.message) return r.data.message;
  if (typeof r.data === 'string' && r.data) return r.data.slice(0, 500);
  return `Docker API responded with ${r.status}`;
}
