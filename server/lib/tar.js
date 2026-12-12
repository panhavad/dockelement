import crypto from 'node:crypto';
import { Transform } from 'node:stream';

/*
 * Streaming tar reader used by stack migration. It passes every byte through
 * unchanged while recording a manifest (type, size, mode, owner, link target
 * and SHA-256 of the content) of each entry, so the data copied to another
 * environment can be verified file by file without buffering archives.
 */

const BLOCK = 512;

function str(buf, off, len) {
  const s = buf.subarray(off, off + len);
  const end = s.indexOf(0);
  return s.subarray(0, end === -1 ? len : end).toString('utf8');
}

function num(buf, off, len) {
  if (buf[off] & 0x80) {
    // GNU base-256 encoding for values that do not fit in octal
    let v = buf[off] & 0x7f;
    for (let i = 1; i < len; i++) v = v * 256 + buf[off + i];
    return v;
  }
  const s = str(buf, off, len).trim();
  return s ? parseInt(s, 8) : 0;
}

function parsePax(buf) {
  const out = {};
  let off = 0;
  while (off < buf.length) {
    const sp = buf.indexOf(0x20, off);
    if (sp === -1) break;
    const len = parseInt(buf.subarray(off, sp).toString('utf8'), 10);
    if (!len) break;
    const rec = buf.subarray(sp + 1, off + len - 1).toString('utf8');
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    off += len;
  }
  return out;
}

const TYPES = { 0: 'file', '': 'file', 7: 'file', 1: 'link', 2: 'symlink', 5: 'dir', 3: 'char', 4: 'block', 6: 'fifo' };
export const normName = (n) => String(n).replace(/^\.\//, '').replace(/\/+$/, '');

export class TarManifest extends Transform {
  constructor() {
    super();
    this.entries = new Map();
    this.bytes = 0;
    this.files = 0;
    this.ended = false;
    this._head = null;
    this._mode = 'header';
    this._left = 0;
    this._sink = null;
    this._meta = null;
    this._pax = {};
    this._global = {};
    this._gnu = {};
    this._entry = null;
  }

  _transform(chunk, _enc, cb) {
    try {
      this._eat(chunk);
      cb(null, chunk);
    } catch (err) {
      cb(err);
    }
  }

  _flush(cb) {
    if (!this.ended && (this.entries.size || this._mode !== 'header' || this._head)) return cb(new Error('The archive ended before its end marker (truncated transfer).'));
    return cb();
  }

  _eat(buf) {
    let off = 0;
    while (off < buf.length) {
      if (this._mode === 'header') {
        const have = this._head ? this._head.length : 0;
        const take = Math.min(BLOCK - have, buf.length - off);
        const part = buf.subarray(off, off + take);
        this._head = this._head ? Buffer.concat([this._head, part]) : Buffer.from(part);
        off += take;
        if (this._head.length === BLOCK) {
          const h = this._head;
          this._head = null;
          this._header(h);
        }
      } else {
        const take = Math.min(this._left, buf.length - off);
        const part = buf.subarray(off, off + take);
        if (this._mode === 'body') {
          if (this._sink === 'hash') this._entry.hash.update(part);
          else if (this._sink === 'meta') this._meta.push(Buffer.from(part));
        }
        this._left -= take;
        off += take;
        if (this._left === 0) this._bodyDone();
      }
    }
  }

  _header(h) {
    if (h.every((b) => b === 0)) {
      this.ended = true;
      return;
    }
    if (this.ended) return;
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== num(h, 148, 8)) throw new Error('Corrupt archive: header checksum mismatch.');
    const type = String.fromCharCode(h[156]).replace('\0', '');
    let size = num(h, 124, 12);
    if (['x', 'g', 'L', 'K'].includes(type)) {
      this._entry = { metaType: type };
      this._meta = [];
      return this._body(size, 'meta');
    }
    const pax = { ...this._global, ...this._pax };
    const prefix = str(h, 345, 155);
    const rawName = pax.path || this._gnu.L || (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100));
    if (pax.size !== undefined) size = Number(pax.size);
    const kind = TYPES[type] || 'other';
    const e = {
      name: normName(rawName),
      type: kind,
      size: kind === 'file' ? size : 0,
      mode: num(h, 100, 8) & 0o7777,
      uid: pax.uid !== undefined ? Number(pax.uid) : num(h, 108, 8),
      gid: pax.gid !== undefined ? Number(pax.gid) : num(h, 116, 8),
      link: pax.linkpath || this._gnu.K || str(h, 157, 100),
    };
    this._pax = {};
    this._gnu = {};
    this._entry = { e, hash: kind === 'file' ? crypto.createHash('sha256') : null };
    return this._body(size, kind === 'file' ? 'hash' : 'skip');
  }

  _body(size, sink) {
    this._sink = sink;
    this._mode = 'body';
    this._left = size;
    this._padAfter = (BLOCK - (size % BLOCK)) % BLOCK;
    if (size === 0) this._bodyDone();
  }

  _bodyDone() {
    if (this._mode === 'body') {
      const cur = this._entry;
      if (cur.metaType) {
        const data = Buffer.concat(this._meta);
        if (cur.metaType === 'x') this._pax = parsePax(data);
        else if (cur.metaType === 'g') this._global = { ...this._global, ...parsePax(data) };
        else this._gnu[cur.metaType] = str(data, 0, data.length);
        this._meta = null;
      } else {
        const { e } = cur;
        if (cur.hash) e.sha256 = cur.hash.digest('hex');
        if (!e.name) e.name = '.';
        this.entries.set(e.name, e);
        if (e.type === 'file') {
          this.files++;
          this.bytes += e.size;
        }
      }
      this._entry = null;
      if (this._padAfter) {
        this._mode = 'pad';
        this._left = this._padAfter;
        return;
      }
    }
    this._mode = 'header';
  }
}

/**
 * Checks that everything in `src` exists identically in `dst`. Extra entries in
 * `dst` (data that already existed on the target) are reported, not fatal.
 * The root entry's permissions are only a warning because bind-mount roots on
 * the target host may be owned by the host.
 */
export function compareManifests(src, dst) {
  const problems = [];
  const warnings = [];
  for (const [name, a] of src.entries) {
    const b = dst.entries.get(name);
    if (!b) {
      problems.push(`${name}: missing on the target`);
      continue;
    }
    if (a.type !== b.type) problems.push(`${name}: is a ${b.type} on the target, expected ${a.type}`);
    else if (a.type === 'file' && (a.size !== b.size || a.sha256 !== b.sha256)) problems.push(a.size !== b.size ? `${name}: size differs (${a.size} bytes expected, ${b.size} found)` : `${name}: SHA-256 checksum differs`);
    else if ((a.type === 'symlink' || a.type === 'link') && a.link !== b.link) problems.push(`${name}: link target differs`);
    else if (a.mode !== b.mode || a.uid !== b.uid || a.gid !== b.gid) {
      const msg = `${name}: permissions differ (${a.uid}:${a.gid} ${a.mode.toString(8)} expected, ${b.uid}:${b.gid} ${b.mode.toString(8)} found)`;
      if (name.includes('/')) problems.push(msg);
      else warnings.push(msg);
    }
    if (problems.length >= 20) break;
  }
  let extra = 0;
  for (const name of dst.entries.keys()) if (!src.entries.has(name)) extra++;
  return { ok: problems.length === 0, problems, warnings, extra };
}

// ---- writer (mock Docker engine and tests) ----

function octal(n, len) {
  return `${n.toString(8).padStart(len - 1, '0')}\0`;
}

function header(name, { type = '0', size = 0, mode = 0o644, uid = 0, gid = 0, link = '', mtime = 0 }) {
  const h = Buffer.alloc(BLOCK);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write(octal(mode, 8), 100);
  h.write(octal(uid, 8), 108);
  h.write(octal(gid, 8), 116);
  h.write(octal(size, 12), 124);
  h.write(octal(mtime, 12), 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write(link.slice(0, 100), 157, 'utf8');
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += h[i];
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

const pad = (n) => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK);

/** Builds a tar archive. entries: [{ name, type: 'file'|'dir'|'symlink', data, mode, uid, gid, link }] */
export function buildTar(entries) {
  const out = [];
  for (const e of entries) {
    const type = e.type === 'dir' ? '5' : e.type === 'symlink' ? '2' : '0';
    const data = e.type === 'file' ? Buffer.from(e.data || '') : Buffer.alloc(0);
    const name = e.type === 'dir' ? `${normName(e.name)}/` : normName(e.name);
    if (Buffer.byteLength(name) > 100 || Buffer.byteLength(e.link || '') > 100) {
      const recs = [`path=${name}`, ...(e.link ? [`linkpath=${e.link}`] : [])].map((r) => {
        let len = Buffer.byteLength(r) + 3;
        while (String(len).length + Buffer.byteLength(r) + 2 > len) len++;
        return `${len} ${r}\n`;
      });
      const pax = Buffer.from(recs.join(''));
      out.push(header('PaxHeader', { type: 'x', size: pax.length }), pax, pad(pax.length));
    }
    out.push(header(name, { type, size: data.length, mode: e.mode ?? (e.type === 'dir' ? 0o755 : 0o644), uid: e.uid || 0, gid: e.gid || 0, link: e.link || '' }), data, pad(data.length));
  }
  out.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(out);
}
