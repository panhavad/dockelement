import { HttpError } from './http.js';

export function cloudflareClient(cfg, token) {
  async function call(method, apiPath, body) {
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
      const msg = (data && data.errors && data.errors.map((e) => e.message).join('; ')) || `Cloudflare responded with ${res.status}`;
      throw new HttpError(res.status === 404 ? 404 : res.status === 401 || res.status === 403 ? 400 : 502, `Cloudflare: ${msg}`);
    }
    return data;
  }

  const api = {
    call,
    async verify() {
      return (await call('GET', '/user/tokens/verify')).result;
    },
    async accounts() {
      return ((await call('GET', '/accounts?per_page=50')).result || []).map((a) => ({ id: a.id, name: a.name }));
    },
    async zones(accountId) {
      const q = accountId ? `&account.id=${encodeURIComponent(accountId)}` : '';
      return ((await call('GET', `/zones?per_page=50${q}`)).result || []).map((z) => ({ id: z.id, name: z.name, status: z.status }));
    },
    async tunnels(accountId) {
      const r = await call('GET', `/accounts/${accountId}/cfd_tunnel?is_deleted=false&per_page=100`);
      return (r.result || []).map((t) => ({
        id: t.id,
        name: t.name,
        status: t.status,
        createdAt: t.created_at,
        connections: (t.connections || []).length,
        remoteConfig: !!t.remote_config || t.config_src === 'cloudflare',
      }));
    },
    async createTunnel(accountId, name) {
      return (await call('POST', `/accounts/${accountId}/cfd_tunnel`, { name, config_src: 'cloudflare' })).result;
    },
    async deleteTunnel(accountId, tunnelId) {
      return (await call('DELETE', `/accounts/${accountId}/cfd_tunnel/${tunnelId}`)).result;
    },
    async tunnelToken(accountId, tunnelId) {
      return (await call('GET', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`)).result;
    },
    async getConfig(accountId, tunnelId) {
      const r = await call('GET', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`);
      return (r.result && r.result.config) || {};
    },
    async putConfig(accountId, tunnelId, config) {
      return (await call('PUT', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`, { config })).result;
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
      const existing = (await call('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(hostname)}`)).result || [];
      const conflict = existing.find((r) => r.type !== 'CNAME');
      if (conflict) throw new HttpError(409, `A ${conflict.type} record already exists for ${hostname}. Remove it in Cloudflare first.`);
      const cname = existing.find((r) => r.type === 'CNAME');
      const record = { type: 'CNAME', name: hostname, content, proxied: true, ttl: 1, comment: 'Managed by DockElement' };
      if (cname) {
        if (cname.content === content && cname.proxied) return cname;
        return (await call('PUT', `/zones/${zoneId}/dns_records/${cname.id}`, record)).result;
      }
      return (await call('POST', `/zones/${zoneId}/dns_records`, record)).result;
    },
    async removeDns(zoneId, hostname, tunnelId) {
      const existing = (await call('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(hostname)}`)).result || [];
      for (const r of existing) {
        if (r.type === 'CNAME' && r.content === `${tunnelId}.cfargotunnel.com`) await call('DELETE', `/zones/${zoneId}/dns_records/${r.id}`);
      }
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
