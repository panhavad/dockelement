import { useEffect, useState } from 'preact/hooks';

const subs = new Set();

export function navigate(to, { replace = false } = {}) {
  if (to === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState']({}, '', to);
  subs.forEach((fn) => fn());
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => subs.forEach((fn) => fn()));

export function useLocation() {
  const [loc, setLoc] = useState({ path: location.pathname, search: location.search });
  useEffect(() => {
    const fn = () => setLoc({ path: location.pathname, search: location.search });
    subs.add(fn);
    return () => subs.delete(fn);
  }, []);
  return loc;
}

export const query = () => Object.fromEntries(new URLSearchParams(location.search));

/** Matches "/app/stacks/:id" style patterns. */
export function matchPath(pattern, path) {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}/?$`);
  const m = re.exec(path);
  if (!m) return null;
  return Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
}

export function Link({ href, children, onClick, ...rest }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        if (onClick) onClick(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(href);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
