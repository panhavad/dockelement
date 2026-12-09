import fs from 'node:fs';
import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const badRequest = (m) => new HttpError(400, m);
export const unauthorized = (m = 'Authentication required.') => new HttpError(401, m);
export const forbidden = (m = 'You do not have permission to perform this action.') => new HttpError(403, m);
export const notFound = (m = 'Not found.') => new HttpError(404, m);

export class Router {
  constructor() {
    this.routes = [];
  }
  on(method, pattern, ...handlers) {
    const keys = [];
    let src = pattern.replace(/\/:([a-zA-Z_]+)/g, (_, k) => {
      keys.push(k);
      return '/([^/]+)';
    });
    if (src.endsWith('/*')) {
      keys.push('rest');
      src = `${src.slice(0, -2)}/(.*)`;
    }
    this.routes.push({ method, re: new RegExp(`^${src}/?$`), keys, handlers });
    return this;
  }
  get(p, ...h) { return this.on('GET', p, ...h); }
  post(p, ...h) { return this.on('POST', p, ...h); }
  put(p, ...h) { return this.on('PUT', p, ...h); }
  patch(p, ...h) { return this.on('PATCH', p, ...h); }
  delete(p, ...h) { return this.on('DELETE', p, ...h); }

  match(method, pathname) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      const params = {};
      r.keys.forEach((k, i) => {
        try {
          params[k] = decodeURIComponent(m[i + 1]);
        } catch {
          params[k] = m[i + 1];
        }
      });
      return { route: r, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function serializeCookie(name, value, opts = {}) {
  let s = `${name}=${encodeURIComponent(value)}; Path=${opts.path || '/'}; SameSite=${opts.sameSite || 'Lax'}`;
  if (opts.httpOnly !== false) s += '; HttpOnly';
  if (opts.secure) s += '; Secure';
  if (opts.maxAge != null) s += `; Max-Age=${Math.floor(opts.maxAge)}`;
  return s;
}

export function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data ?? null);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

export function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https://avatars.githubusercontent.com https://*.googleusercontent.com",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
  );
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/**
 * Static file server. Hashed files in /assets are cached forever; everything
 * else (index.html, build-info.json) is `no-cache` so a server update is picked
 * up on the very next navigation.
 */
export function serveStatic(webDir, req, res, pathname) {
  if (!fs.existsSync(webDir)) return false;
  let rel = pathname;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  const filePath = path.normalize(path.join(webDir, rel));
  if (!filePath.startsWith(path.normalize(webDir + path.sep)) && filePath !== path.normalize(webDir)) return false;
  let target = filePath;
  let isIndex = false;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    if (path.extname(rel)) return false;
    target = path.join(webDir, 'index.html');
    isIndex = true;
    if (!fs.existsSync(target)) return false;
  }
  const ext = path.extname(target);
  const immutable = !isIndex && rel.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache, no-store, must-revalidate',
    ...(immutable ? {} : { Pragma: 'no-cache', Expires: '0' }),
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(target).pipe(res);
  return true;
}
