import { useEffect, useState, useCallback, useRef } from 'preact/hooks';
import { api, setApiEnv } from './api.js';

/** Minimal global store with a React-style hook. */
function createStore(initial) {
  let state = initial;
  const subs = new Set();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
      subs.forEach((fn) => fn(state));
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

export const appStore = createStore({
  user: null,
  authState: null,
  docker: null,
  theme: localStorage.getItem('de-theme') || 'light',
  sidebarCollapsed: localStorage.getItem('de-sidebar') === '1',
  tourOpen: false,
  toasts: [],
  envId: localStorage.getItem('de-env') || 'local',
  environments: [],
});
setApiEnv(appStore.get().envId);

/** Switches the environment every Docker page talks to. */
export function setEnv(id) {
  const envId = id || 'local';
  localStorage.setItem('de-env', envId);
  setApiEnv(envId);
  appStore.set({ envId, docker: null });
}

export const currentEnv = (s = appStore.get()) => s.environments.find((e) => e.id === s.envId) || { id: s.envId, name: s.envId === 'local' ? 'Local' : 'Environment', type: s.envId === 'local' ? 'local' : 'edge', status: {} };

export async function loadEnvironments() {
  try {
    const { environments } = await api.get('/api/environments');
    appStore.set({ environments });
    if (!environments.some((e) => e.id === appStore.get().envId)) setEnv('local');
    return environments;
  } catch {
    return appStore.get().environments;
  }
}

export function useApp(selector = (s) => s) {
  const [value, setValue] = useState(() => selector(appStore.get()));
  const sel = useRef(selector);
  sel.current = selector;
  useEffect(() => appStore.subscribe((s) => setValue(sel.current(s))), []);
  return value;
}

export function setTheme(theme) {
  localStorage.setItem('de-theme', theme);
  document.documentElement.dataset.theme = theme;
  appStore.set({ theme });
}

let toastId = 0;
export function toast(message, type = 'info', timeout = 4500) {
  const id = ++toastId;
  appStore.set((s) => ({ toasts: [...s.toasts, { id, message, type }] }));
  setTimeout(() => appStore.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), timeout);
}
toast.success = (m) => toast(m, 'success');
toast.error = (m) => toast(m, 'error', 7000);

export const isActive = (user) => !!user && user.state === 'active';

/**
 * Runs `fn` for each selected item one after another and reports the outcome
 * once: "Removed 3", or which ones failed and why.
 */
export async function runBulk(items, fn, { done = 'Done', name = (x) => String(x) } = {}) {
  let ok = 0;
  const failed = [];
  for (const item of items) {
    try {
      await fn(item);
      ok++;
    } catch (err) {
      failed.push(`${name(item)}: ${err.message}`);
    }
  }
  if (ok) toast.success(`${done}: ${ok} of ${items.length}`);
  if (failed.length) toast.error(`${failed.length} failed - ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '; ...' : ''}`);
  return { ok, failed };
}

/**
 * Data hook with optional polling. Polling pauses while the tab is hidden so
 * idle browsers do not load the server.
 */
export function useApi(path, { interval = 0, enabled = true, transform } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: !!path && enabled });
  const live = useRef(true);
  const load = useCallback(async (quiet = false) => {
    if (!path || !enabled) return;
    if (!quiet) setState((s) => ({ ...s, loading: true }));
    try {
      const data = await api.get(path);
      if (live.current) setState({ data: transform ? transform(data) : data, error: null, loading: false });
    } catch (error) {
      if (live.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [path, enabled]);
  useEffect(() => {
    live.current = true;
    load();
    let t;
    if (interval) {
      t = setInterval(() => {
        if (document.visibilityState === 'visible') load(true);
      }, interval);
    }
    return () => {
      live.current = false;
      clearInterval(t);
    };
  }, [load, interval]);
  return { ...state, reload: load, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

/** Wraps an async action with busy state + toast on error. */
export function useAction() {
  const [busy, setBusy] = useState(null);
  const run = useCallback(async (key, fn, success) => {
    setBusy(key);
    try {
      const r = await fn();
      if (success) toast.success(success);
      return r;
    } catch (err) {
      toast.error(err.message);
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);
  return [busy, run];
}
