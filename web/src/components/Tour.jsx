import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { Compass, ArrowRight, ArrowLeft, X, Check } from 'lucide-preact';
import { api } from '../api.js';
import { appStore, useApp } from '../state.js';
import { Button, IconButton } from './ui.jsx';

const STEPS = [
  { title: 'Welcome to DockElement', body: 'A lightweight control panel for Docker. This short tour shows where everything lives. You can replay it any time from the help button in the header.' },
  { target: 'nav-dashboard', title: 'Dashboard', body: 'A live overview of the Docker engine: running containers, stacks, images, volumes and networks at a glance.' },
  { target: 'env-switcher', title: 'Environments', body: 'Switch between the local Docker engine and remote machines running the DockElement edge agent. Every page works on the environment selected here.' },
  { target: 'nav-stacks', title: 'Stacks', body: 'Deploy Docker Compose stacks from the built-in editor or straight from a Git repository. Enable polling to redeploy automatically when a new commit lands.' },
  { target: 'nav-workloads', title: 'Containers, images, networks and volumes', body: 'Start, stop, inspect and clean up individual resources. Read logs and live resource usage for every container.' },
  { target: 'nav-sources', title: 'Sources', body: 'Connect one or more GitHub accounts with a username and token, then browse repositories, branches and compose files without extra credentials.' },
  { target: 'nav-tunnels', title: 'Cloudflare Tunnels', body: 'Connect Cloudflare to create tunnels, run connectors and publish stacks on a public hostname. DNS records are created for you on deploy.' },
  { target: 'nav-admin', title: 'Administration', body: 'Approve new users, set expiration dates, generate license keys and configure Google sign-in and the landing page.', adminOnly: true },
  { target: 'header-status', title: 'Engine status', body: 'Shows whether the Docker engine is reachable and which version it runs.' },
  { target: 'header-user', title: 'Your account and license', body: 'Your username and license status. Open Account settings to change your password, enable two-factor authentication or enter a license key.' },
  { target: 'header-help', title: 'Need a refresher?', body: 'Click the help button whenever you want to see this tour again. The moon icon next to it switches between light and dark mode.' },
];

export function Tour() {
  const { tourOpen, user } = useApp();
  const steps = STEPS.filter((s) => !s.adminOnly || (user && user.role === 'admin'));
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const step = steps[i];

  useEffect(() => {
    if (tourOpen) setI(0);
  }, [tourOpen]);

  useLayoutEffect(() => {
    if (!tourOpen || !step) return undefined;
    const measure = () => {
      const el = step.target && document.querySelector(`[data-tour="${step.target}"]`);
      if (!el) return setRect(null);
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      setRect({ top: r.top - 4, left: r.left - 4, width: r.width + 8, height: r.height + 8 });
      return undefined;
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [tourOpen, i, step && step.target]);

  if (!tourOpen || !step) return null;

  const finish = async () => {
    appStore.set({ tourOpen: false });
    if (user && !user.tourDone) {
      await api.post('/api/account/tour', { done: true }).catch(() => {});
      appStore.set((s) => ({ user: s.user ? { ...s.user, tourDone: true } : s.user }));
    }
  };

  const W = 320;
  let pop;
  if (!rect) pop = { top: window.innerHeight / 2 - 110, left: window.innerWidth / 2 - W / 2 };
  else if (rect.left + rect.width + W + 24 < window.innerWidth) pop = { top: Math.max(12, Math.min(rect.top, window.innerHeight - 220)), left: rect.left + rect.width + 14 };
  else pop = { top: Math.min(rect.top + rect.height + 12, window.innerHeight - 220), left: Math.max(12, Math.min(rect.left + rect.width - W, window.innerWidth - W - 12)) };

  return (
    <>
      <div class="tour-spot" style={rect || { top: pop.top + 100, left: window.innerWidth / 2, width: 0, height: 0 }} />
      <div class="tour-pop" style={pop} role="dialog" aria-label="Guided tour">
        <div class="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <span class="small muted">
            Step {i + 1} of {steps.length}
          </span>
          <IconButton size="sm" icon={X} title="Close tour" onClick={finish} />
        </div>
        <h4>
          <Compass size={17} color="var(--primary)" />
          {step.title}
        </h4>
        <p>{step.body}</p>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <div class="tour-dots">
            {steps.map((_, k) => (
              <span key={k} class={k === i ? 'on' : ''} />
            ))}
          </div>
          <div class="row">
            {i > 0 && (
              <Button size="sm" variant="outline" icon={ArrowLeft} onClick={() => setI(i - 1)}>
                Back
              </Button>
            )}
            {i < steps.length - 1 ? (
              <Button size="sm" variant="primary" icon={ArrowRight} onClick={() => setI(i + 1)}>
                Next
              </Button>
            ) : (
              <Button size="sm" variant="primary" icon={Check} onClick={finish}>
                Finish
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
