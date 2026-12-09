import { useEffect } from 'preact/hooks';
import { ChevronRight } from 'lucide-preact';
import { Link } from '../router.jsx';

export function PageHead({ crumbs = [], title, actions, icon: Icon }) {
  return (
    <div class="page-head">
      <div class="crumbs">
        {Icon && <Icon size={18} />}
        {crumbs.map((c) => (
          <>
            {c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
            <ChevronRight size={14} class="muted" />
          </>
        ))}
        <b>{title}</b>
      </div>
      {actions && <div class="page-actions">{actions}</div>}
    </div>
  );
}

/** Re-runs `fn` when the header refresh button is pressed. */
export function useRefresh(fn) {
  useEffect(() => {
    window.addEventListener('de-refresh', fn);
    return () => window.removeEventListener('de-refresh', fn);
  }, [fn]);
}
