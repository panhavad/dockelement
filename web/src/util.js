export function formatBytes(n) {
  if (n == null || Number.isNaN(n)) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

export function timeAgo(input) {
  if (!input) return '-';
  const t = typeof input === 'number' ? (input < 1e12 ? input * 1000 : input) : Date.parse(input);
  if (Number.isNaN(t)) return '-';
  const s = Math.round((Date.now() - t) / 1000);
  const abs = Math.abs(s);
  const fmt = (v, unit) => `${v} ${unit}${v === 1 ? '' : 's'}`;
  let out;
  if (abs < 60) out = fmt(abs, 'second');
  else if (abs < 3600) out = fmt(Math.round(abs / 60), 'minute');
  else if (abs < 86400) out = fmt(Math.round(abs / 3600), 'hour');
  else if (abs < 86400 * 45) out = fmt(Math.round(abs / 86400), 'day');
  else out = fmt(Math.round(abs / (86400 * 30)), 'month');
  return s >= 0 ? `${out} ago` : `in ${out}`;
}

export function formatDate(input, withTime = true) {
  if (!input) return '-';
  const d = new Date(typeof input === 'number' && input < 1e12 ? input * 1000 : input);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString(undefined, withTime ? { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } : { year: 'numeric', month: 'short', day: 'numeric' });
}

export const shortId = (id) => String(id || '').replace(/^sha256:/, '').slice(0, 12);
export const containerName = (c) => ((c.Names && c.Names[0]) || c.Name || '').replace(/^\//, '');
export const composeProject = (c) => (c.Labels || (c.Config && c.Config.Labels) || {})['com.docker.compose.project'] || '';

export function stateColor(state) {
  return { running: 'green', exited: 'red', dead: 'red', paused: 'amber', restarting: 'amber', created: 'blue' }[state] || '';
}

export function licenseText(user) {
  if (!user) return '';
  if (user.role === 'admin' || !user.expiresAt) return 'No expiry';
  const t = Date.parse(user.expiresAt);
  if (t <= Date.now()) return 'Expired';
  return `Until ${formatDate(user.expiresAt, false)}`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  }
}

export function sortBy(list, key, dir = 1) {
  return [...list].sort((a, b) => {
    const va = typeof key === 'function' ? key(a) : a[key];
    const vb = typeof key === 'function' ? key(b) : b[key];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true })) * dir;
  });
}
