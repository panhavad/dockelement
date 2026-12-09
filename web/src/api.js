export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data || {};
    this.code = this.data.code || '';
  }
}

const listeners = new Set();
let currentEnv = 'local';
/** Environment the Docker/stack calls are routed to (sent as a header). */
export const setApiEnv = (id) => {
  currentEnv = id || 'local';
};
/** Subscribe to API auth/state failures (401 or account-state 403s). */
export const onApiFailure = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      headers: {
        Accept: 'application/json',
        'X-DockElement-Env': currentEnv,
        ...(method !== 'GET' ? { 'X-Requested-With': 'DockElement' } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Cannot reach the DockElement server. Check your connection.');
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const err = new ApiError(res.status, (data && data.error) || `Request failed (${res.status})`, data);
    if (res.status === 401 || (res.status === 403 && err.code.startsWith('ACCOUNT_'))) listeners.forEach((fn) => fn(err));
    throw err;
  }
  return data;
}

api.get = (p, o) => api(p, o);
api.post = (p, body = {}) => api(p, { method: 'POST', body });
api.put = (p, body = {}) => api(p, { method: 'PUT', body });
api.patch = (p, body = {}) => api(p, { method: 'PATCH', body });
api.del = (p) => api(p, { method: 'DELETE' });
