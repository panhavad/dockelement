import { HttpError } from './http.js';

/** Token permissions, with the names newer Cloudflare dashboards use where they differ. */
export const PERMS = {
  accounts: 'Account > Account Settings > Read',
  tunnelRead: 'Account > Cloudflare Tunnel > Read',
  tunnelEdit: 'Account > Cloudflare Tunnel > Edit (newer dashboards: "Cloudflare One Connector: cloudflared" > Edit)',
  zoneRead: 'Zone > Zone > Read',
  dnsEdit: 'Zone > DNS > Edit',
};

/** True when Cloudflare refused the token for this call (as opposed to a bad request or missing resource). */
export const isPermissionDenied = (err) => !!err && (err.cfStatus === 401 || (err.cfCodes || []).some((c) => c === 10000 || c === 9109));

/**
 * cloudflared connector arguments: HTTP/2 over IPv4 to the Cloudflare edge,
 * which also works on networks that block QUIC (UDP 7844) or lack IPv6.
 */
export const cloudflaredCommand = (token) => ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--edge-ip-version', '4', 'run', '--token', token];

/**
 * Connectors (cloudflared instances) currently connected to a tunnel, as seen by
 * Cloudflare. Each connector keeps several connections to edge data centers.
 */
export function connectorsOf(connections) {
  const byClient = new Map();
  for (const c of connections || []) {
    const id = c.client_id || c.id || 'unknown';
    const cur = byClient.get(id) || { id, version: c.client_version || '', originIp: c.origin_ip || '', colos: [], openedAt: c.opened_at || '', connections: 0 };
    cur.connections++;
    if (c.colo_name && !cur.colos.includes(c.colo_name)) cur.colos.push(c.colo_name);
    if (c.opened_at && (!cur.openedAt || c.opened_at < cur.openedAt)) cur.openedAt = c.opened_at;
    byClient.set(id, cur);
  }
  return [...byClient.values()];
}

export function cloudflareClient(cfg, token) {
  async function call(method, apiPath, body, need) {
    let res;
    try {
      res = await fetch(cfg.cloudflareApi + apiPath, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DockElement' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      throw new HttpError(502, `Cloudflare is not reachable: ${err.message}`);
    }
    let data = null;
    try {
      data = await res.json();
    } catch { /* ignore */ }
    if (!res.ok || (data && data.success === false)) {
      const errors = (data && data.errors) || [];
      const msg = errors.map((e) => e.message).join('; ') || `Cloudflare responded with ${res.status}`;
      const codes = errors.map((e) => Number(e.code)).filter(Boolean);
      let text = `Cloudflare: ${msg}${codes.length ? ` (code ${codes.join(', ')})` : ''}`;
      const denied = res.status === 401 || codes.includes(10000) || codes.includes(9109);
      if (denied && need) text = `Cloudflare refused the API token (${msg}). Make sure the token is valid and has the permission "${need}", then use "Update token" on this connection under Tunnels.`;
      const err = new HttpError(res.status === 404 ? 404 : res.status === 401 || res.status === 403 ? 400 : 502, text);
      err.cfStatus = res.status;
      err.cfCodes = codes;
      err.cfMessage = msg;
      throw err;
    }
    return data;
  }

  const api = {
    call,
    async verify() {
      return (await call('GET', '/user/tokens/verify')).result;
    },
    async accounts() {
      return ((await call('GET', '/accounts?per_page=50', null, PERMS.accounts)).result || []).map((a) => ({ id: a.id, name: a.name }));
    },
    async zones(accountId) {
      const q = accountId ? `&account.id=${encodeURIComponent(accountId)}` : '';
      return ((await call('GET', `/zones?per_page=50${q}`, null, PERMS.zoneRead)).result || []).map((z) => ({ id: z.id, name: z.name, status: z.status }));
    },
    async tunnels(accountId) {
      const r = await call('GET', `/accounts/${accountId}/cfd_tunnel?is_deleted=false&per_page=100`, null, PERMS.tunnelRead);
      return (r.result || []).map((t) => ({
        id: t.id,
        name: t.name,
        status: t.status,
        createdAt: t.created_at,
        connections: (t.connections || []).length,
        connectors: connectorsOf(t.connections),
        remoteConfig: !!t.remote_config || t.config_src === 'cloudflare',
      }));
    },
    async createTunnel(accountId, name) {
      return (await call('POST', `/accounts/${accountId}/cfd_tunnel`, { name, config_src: 'cloudflare' }, PERMS.tunnelEdit)).result;
    },
    async deleteTunnel(accountId, tunnelId) {
      return (await call('DELETE', `/accounts/${accountId}/cfd_tunnel/${tunnelId}`, null, PERMS.tunnelEdit)).result;
    },
    async tunnelToken(accountId, tunnelId) {
      return (await call('GET', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`, null, PERMS.tunnelEdit)).result;
    },
    async getConfig(accountId, tunnelId) {
      const r = await call('GET', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`, null, PERMS.tunnelRead);
      return (r.result && r.result.config) || {};
    },
    async putConfig(accountId, tunnelId, config) {
      return (await call('PUT', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`, { config }, PERMS.tunnelEdit)).result;
    },
    async routes(accountId, tunnelId) {
      const cfgObj = await api.getConfig(accountId, tunnelId);
      return (cfgObj.ingress || []).filter((r) => r.hostname).map((r) => ({ hostname: r.hostname, service: r.service, path: r.path || '' }));
    },
    /** Inserts/replaces the ingress rule for `hostname`, keeping the catch-all rule last. */
    async upsertRoute(accountId, tunnelId, { hostname, service }) {
      const current = await api.getConfig(accountId, tunnelId);
      const ingress = (current.ingress || []).filter((r) => (r.hostname || r.path) && r.hostname !== hostname);
      ingress.push({ hostname, service, originRequest: {} });
      ingress.push({ service: 'http_status:404' });
      await api.putConfig(accountId, tunnelId, { ...current, ingress });
    },
    async removeRoute(accountId, tunnelId, hostname) {
      const current = await api.getConfig(accountId, tunnelId);
      const ingress = (current.ingress || []).filter((r) => (r.hostname || r.path) && r.hostname !== hostname);
      ingress.push({ service: 'http_status:404' });
      await api.putConfig(accountId, tunnelId, { ...current, ingress });
    },
    /** Points `hostname` at the tunnel via a proxied CNAME (creates or updates). */
    async ensureDns(zoneId, hostname, tunnelId) {
      const content = `${tunnelId}.cfargotunnel.com`;
      const existing = (await call('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(hostname)}`, null, PERMS.dnsEdit)).result || [];
      const conflict = existing.find((r) => r.type !== 'CNAME');
      if (conflict) throw new HttpError(409, `A ${conflict.type} record already exists for ${hostname}. Remove it in Cloudflare first.`);
      const cname = existing.find((r) => r.type === 'CNAME');
      const record = { type: 'CNAME', name: hostname, content, proxied: true, ttl: 1, comment: 'Managed by DockElement' };
      if (cname) {
        if (cname.content === content && cname.proxied) return cname;
        return (await call('PUT', `/zones/${zoneId}/dns_records/${cname.id}`, record, PERMS.dnsEdit)).result;
      }
      return (await call('POST', `/zones/${zoneId}/dns_records`, record, PERMS.dnsEdit)).result;
    },
    async removeDns(zoneId, hostname, tunnelId) {
      const existing = (await call('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(hostname)}`, null, PERMS.dnsEdit)).result || [];
      let removed = 0;
      for (const r of existing) {
        if (r.type === 'CNAME' && r.content === `${tunnelId}.cfargotunnel.com`) {
          await call('DELETE', `/zones/${zoneId}/dns_records/${r.id}`, null, PERMS.dnsEdit);
          removed++;
        }
      }
      return removed;
    },
    /** The account's zone (domain) that contains `hostname`, most specific first; null if none. */
    async zoneFor(accountId, hostname) {
      const labels = String(hostname).toLowerCase().split('.');
      for (let i = 0; i < labels.length - 1; i++) {
        const name = labels.slice(i).join('.');
        const q = `name=${encodeURIComponent(name)}${accountId ? `&account.id=${encodeURIComponent(accountId)}` : ''}`;
        const found = ((await call('GET', `/zones?${q}`, null, PERMS.zoneRead)).result || []).find((z) => z.name === name);
        if (found) return { id: found.id, name: found.name };
      }
      return null;
    },
    /**
     * Checks what the token may do without changing anything: write access is
     * probed with requests Cloudflare must reject as invalid (a tunnel that does
     * not exist, an empty DNS record) - a token lacking the permission is refused
     * before validation, one that has it gets a validation error instead.
     */
    async checkPermissions(accountId) {
      const checks = [];
      const probe = async (key, fn) => {
        try {
          await fn();
          checks.push({ key, label: PERMS[key], ok: true });
        } catch (err) {
          if (isPermissionDenied(err)) checks.push({ key, label: PERMS[key], ok: false, detail: err.cfMessage });
          else if (err.status === 502 && !err.cfStatus) throw err;
          else checks.push({ key, label: PERMS[key], ok: true });
        }
      };
      await probe('tunnelRead', () => call('GET', `/accounts/${accountId}/cfd_tunnel?per_page=1`));
      await probe('tunnelEdit', () => call('PUT', `/accounts/${accountId}/cfd_tunnel/00000000-0000-0000-0000-000000000000/configurations`, { config: { ingress: [{ service: 'http_status:404' }] } }));
      let zones = [];
      await probe('zoneRead', async () => {
        zones = await api.zones(accountId);
      });
      const dns = [];
      for (const z of zones.slice(0, 20)) {
        try {
          await call('POST', `/zones/${z.id}/dns_records`, {});
          dns.push({ zone: z.name, ok: true });
        } catch (err) {
          dns.push({ zone: z.name, ok: !isPermissionDenied(err) });
        }
      }
      if (dns.length) {
        const denied = dns.filter((d) => !d.ok).map((d) => d.zone);
        checks.push({ key: 'dnsEdit', label: PERMS.dnsEdit, ok: !denied.length, detail: denied.length ? `not allowed on ${denied.join(', ')}` : '', zones: dns });
      }
      return { checkedAt: new Date().toISOString(), accountId, ok: checks.every((c) => c.ok), checks };
    },
  };
  return api;
}

export function validateHostname(h) {
  if (typeof h !== 'string' || h.length > 253 || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(h)) {
    throw new HttpError(400, 'Invalid hostname.');
  }
  return h.toLowerCase();
}

export function validateCfId(id, label = 'ID') {
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new HttpError(400, `Invalid ${label}.`);
  return id;
}
