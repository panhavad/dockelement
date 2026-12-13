import { useEffect, useRef, useState } from 'preact/hooks';
import {
  PanelLeftClose, PanelLeftOpen, CircleHelp, Moon, Sun, LogOut, UserCog, ShieldCheck, LayoutDashboard, Layers, Container, Package, Network,
  HardDrive, Cloud, Users, Ticket, Settings, History, CirclePlus, ChevronsLeft, ChevronsRight, RefreshCw, Ticket as TicketIcon, Hourglass, Shield,
  Server, RadioTower, ChevronsUpDown, Check, Settings2, Globe2,
} from 'lucide-preact';
import { api } from '../api.js';
import { appStore, useApp, setTheme, toast, isActive, useApi, setEnv, currentEnv, loadEnvironments } from '../state.js';
import { Link, navigate } from '../router.jsx';
import { IconButton, Logo, GitHubIcon, Button, Input, Alert } from './ui.jsx';
import { formatDate, licenseText, timeAgo } from '../util.js';

export async function refreshMe() {
  try {
    const { user } = await api.get('/api/auth/me');
    appStore.set({ user });
    return user;
  } catch {
    appStore.set({ user: null });
    return null;
  }
}

export async function logout() {
  await api.post('/api/auth/logout').catch(() => {});
  appStore.set({ user: null, docker: null });
  navigate('/login');
}

function Header() {
  const app = useApp();
  const { user, theme, docker, sidebarCollapsed } = app;
  const env = currentEnv(app);
  const pending = useApi(user && user.role === 'admin' ? '/api/admin/users' : null, { interval: 30000 });
  const pendingCount = pending.data ? pending.data.users.filter((u) => u.state === 'pending').length : 0;
  return (
    <header class="header">
      <div class="header-left">
        <IconButton
          icon={sidebarCollapsed ? PanelLeftOpen : PanelLeftClose}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => {
            localStorage.setItem('de-sidebar', sidebarCollapsed ? '0' : '1');
            appStore.set({ sidebarCollapsed: !sidebarCollapsed });
          }}
        />
        <IconButton icon={RefreshCw} title="Reload data" onClick={() => window.dispatchEvent(new CustomEvent('de-refresh'))} />
        <IconButton icon={CircleHelp} title="Take the guided tour" data-tour="header-help" onClick={() => appStore.set({ tourOpen: true })} />
        <IconButton icon={theme === 'dark' ? Sun : Moon} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} data-tour="header-theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
      </div>
      <Link href="/app" class="brand" style={{ textDecoration: 'none' }}>
        <Logo />
        DockElement
      </Link>
      <div class="header-right">
        <Link href="/app" class={`chip ${docker && docker.reachable ? 'success' : docker ? 'danger' : ''}`} data-tour="header-status" title={docker ? docker.host : 'Checking Docker engine'} style={{ textDecoration: 'none' }}>
          <span class={`dot ${docker && docker.reachable ? 'green' : docker ? 'red' : ''}`} />
          {env.name} · {docker ? (docker.reachable ? `Engine ${docker.version || 'online'}` : 'offline') : '...'}
        </Link>
        {user && user.role === 'admin' && (
          <Link href="/app/admin/users" class="chip primary" style={{ textDecoration: 'none' }} title="Administration">
            <ShieldCheck size={14} />
            Admin
            {pendingCount > 0 && <span class="badge amber plain">{pendingCount}</span>}
          </Link>
        )}
        <IconButton icon={UserCog} title="Account settings" onClick={() => navigate('/app/account')} />
        <IconButton icon={LogOut} title="Sign out" onClick={logout} />
        {user && (
          <div class="user-meta" data-tour="header-user">
            <span>User:</span>
            <b>{user.username}</b>
            <span>License:</span>
            <b style={{ color: user.state === 'expired' ? 'var(--danger)' : undefined }}>{licenseText(user)}</b>
          </div>
        )}
      </div>
    </header>
  );
}

export function envStatusColor(e) {
  if (!e || !e.status) return '';
  if (!e.status.online) return 'red';
  return e.status.dockerReachable === false ? 'amber' : 'green';
}

function EnvSwitcher({ collapsed }) {
  const app = useApp();
  const env = currentEnv(app);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const Icon = env.type === 'local' ? Server : RadioTower;
  return (
    <div class="env-switch" ref={ref} data-tour="env-switcher">
      <button type="button" class="env-current" onClick={() => setOpen(!open)} title={`Environment: ${env.name}`} aria-haspopup="listbox" aria-expanded={open}>
        <span class="env-icon">
          <Icon size={16} />
          <span class={`dot ${envStatusColor(env)}`} />
        </span>
        {!collapsed && (
          <>
            <span class="env-text">
              <b class="truncate">{env.name}</b>
              <small class="truncate">{env.type === 'local' ? 'Local engine' : `Edge · ${(env.status && env.status.hostname) || env.url || ''}`}</small>
            </span>
            <ChevronsUpDown size={15} class="muted" />
          </>
        )}
      </button>
      {open && (
        <div class="env-menu" role="listbox">
          <div class="nav-group-title">Switch environment</div>
          {app.environments.map((e) => (
            <button
              type="button"
              key={e.id}
              role="option"
              aria-selected={e.id === env.id}
              class={`env-option ${e.id === env.id ? 'on' : ''}`}
              onClick={() => {
                setOpen(false);
                if (e.id !== env.id) {
                  setEnv(e.id);
                  toast(`Switched to ${e.name}`, 'info', 2500);
                  if (/^\/app\/(stacks|containers)\/[^/]+$/.test(location.pathname) && !location.pathname.endsWith('/new')) navigate(location.pathname.startsWith('/app/stacks') ? '/app/stacks' : '/app/containers');
                }
              }}
            >
              {e.type === 'local' ? <Server size={15} /> : <RadioTower size={15} />}
              <span class="env-text">
                <b class="truncate">{e.name}</b>
                <small class="truncate">{e.type === 'local' ? 'Local engine' : e.status && e.status.online ? `Online · ${e.status.hostname || e.url}` : 'Offline'}</small>
              </span>
              <span class={`dot ${envStatusColor(e)}`} />
              {e.id === env.id && <Check size={14} color="var(--primary)" />}
            </button>
          ))}
          <Link href="/app/environments" class="env-option manage" onClick={() => setOpen(false)}>
            <Settings2 size={15} />
            <span>Manage environments</span>
          </Link>
        </div>
      )}
    </div>
  );
}

function NavItem({ href, icon: Icon, label, active, count, disabled, tour, children }) {
  return (
    <>
      <Link href={href} class={`nav-item ${active ? 'active' : ''} ${disabled ? 'disabled' : ''}`} data-tour={tour} title={label}>
        <Icon size={17} />
        <span>{label}</span>
        {count != null && <span class="count">{count}</span>}
      </Link>
      {children}
    </>
  );
}

function Sidebar({ path }) {
  const { user, sidebarCollapsed, envId } = useApp();
  const active = isActive(user);
  const stacks = useApi(active ? '/api/stacks' : null, { interval: 10000 });
  const containers = useApi(active ? '/api/docker/containers/json?all=1' : null, { interval: 15000 });
  useEffect(() => {
    const fn = () => {
      stacks.reload(true);
      containers.reload(true);
    };
    window.addEventListener('de-refresh', fn);
    window.addEventListener('de-stacks-changed', fn);
    return () => {
      window.removeEventListener('de-refresh', fn);
      window.removeEventListener('de-stacks-changed', fn);
    };
  }, [stacks.reload, containers.reload]);
  const is = (p, exact) => (exact ? path === p : path === p || path.startsWith(`${p}/`));
  const stackList = ((stacks.data && stacks.data.stacks) || []).filter((s) => (s.envId || 'local') === envId);
  const cs = containers.data || [];
  const running = (name) => cs.filter((c) => c.Labels && c.Labels['com.docker.compose.project'] === name && c.State === 'running').length;
  const total = (name) => cs.filter((c) => c.Labels && c.Labels['com.docker.compose.project'] === name).length;

  return (
    <aside class="sidebar" data-tour="sidebar">
      <div class="sidebar-head">
        <IconButton
          size="sm"
          icon={sidebarCollapsed ? ChevronsRight : ChevronsLeft}
          title="Toggle sidebar"
          onClick={() => {
            localStorage.setItem('de-sidebar', sidebarCollapsed ? '0' : '1');
            appStore.set({ sidebarCollapsed: !sidebarCollapsed });
          }}
        />
        <span>Browse environment</span>
      </div>
      {active && <EnvSwitcher collapsed={sidebarCollapsed} />}
      <nav class="sidebar-scroll">
        <NavItem href="/app/overview" icon={Globe2} label="Overview" active={is('/app/overview')} disabled={!active} tour="nav-overview" />
        <NavItem href="/app" icon={LayoutDashboard} label="Dashboard" active={is('/app', true)} disabled={!active} tour="nav-dashboard" />
        <NavItem href="/app/environments" icon={RadioTower} label="Environments" active={is('/app/environments')} disabled={!active} tour="nav-environments" />
        <div class="nav-group">
          <div class="nav-group-title">Deploy</div>
          <NavItem href="/app/stacks" icon={Layers} label="Stacks" active={is('/app/stacks', true)} count={stackList.length || null} disabled={!active} tour="nav-stacks">
            {active && (
              <div class="nav-sub">
                {stackList.slice(0, 12).map((s) => {
                  const r = running(s.name);
                  const t = total(s.name);
                  const color = s.status === 'error' ? 'red' : s.status === 'deploying' ? 'blue' : r && r === t ? 'green' : r ? 'amber' : '';
                  return (
                    <Link key={s.id} href={`/app/stacks/${s.id}`} class={`nav-item ${is(`/app/stacks/${s.id}`) ? 'active' : ''}`}>
                      <span class={`dot ${color}`} />
                      <span class="truncate">
                        {s.name}
                        <small>
                          {r}/{t} running · {s.source === 'git' ? 'Git' : 'Editor'}
                        </small>
                      </span>
                    </Link>
                  );
                })}
                <Link href="/app/stacks/new" class={`nav-item new ${is('/app/stacks/new') ? 'active' : ''}`}>
                  <CirclePlus size={15} />
                  <span>New stack</span>
                </Link>
              </div>
            )}
          </NavItem>
        </div>
        <div class="nav-group" data-tour="nav-workloads">
          <div class="nav-group-title">Resources</div>
          <NavItem href="/app/containers" icon={Container} label="Containers" active={is('/app/containers')} count={cs.length || null} disabled={!active} />
          <NavItem href="/app/images" icon={Package} label="Images" active={is('/app/images')} disabled={!active} />
          <NavItem href="/app/networks" icon={Network} label="Networks" active={is('/app/networks')} disabled={!active} />
          <NavItem href="/app/volumes" icon={HardDrive} label="Volumes" active={is('/app/volumes')} disabled={!active} />
        </div>
        <div class="nav-group">
          <div class="nav-group-title" title="GitHub accounts, Cloudflare connections and tunnels are the same in every environment">Integrations · all environments</div>
          <Link href="/app/sources" class={`nav-item ${is('/app/sources') ? 'active' : ''} ${!active ? 'disabled' : ''}`} data-tour="nav-sources" title="Sources">
            <GitHubIcon size={17} />
            <span>Sources</span>
          </Link>
          <NavItem href="/app/tunnels" icon={Cloud} label="Tunnels" active={is('/app/tunnels')} disabled={!active} tour="nav-tunnels" />
        </div>
        {user && user.role === 'admin' && (
          <div class="nav-group" data-tour="nav-admin">
            <div class="nav-group-title">Administration</div>
            <NavItem href="/app/admin/users" icon={Users} label="Users" active={is('/app/admin/users')} />
            <NavItem href="/app/admin/licenses" icon={Ticket} label="License keys" active={is('/app/admin/licenses')} />
            <NavItem href="/app/admin/settings" icon={Settings} label="Settings" active={is('/app/admin/settings')} />
            <NavItem href="/app/admin/activity" icon={History} label="Activity" active={is('/app/admin/activity')} />
          </div>
        )}
        <div class="nav-group">
          <div class="nav-group-title">You</div>
          <NavItem href="/app/account" icon={UserCog} label="Account" active={is('/app/account')} tour="nav-account" />
        </div>
      </nav>
      <div class="sidebar-foot">
        DockElement v{__APP_VERSION__}
        <br />
        Built {formatDate(__BUILD_TIME__)}
      </div>
    </aside>
  );
}

export function LockBanner({ user }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user || user.state === 'active') return null;
  const redeem = async () => {
    setBusy(true);
    try {
      const { user: u } = await api.post('/api/account/license', { key });
      appStore.set({ user: u });
      toast.success('License applied. Your account is active again.');
      setKey('');
      window.dispatchEvent(new CustomEvent('de-refresh'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="card card-pad lock-banner" style={{ maxWidth: 1500, margin: '0 auto 12px' }}>
      {user.state === 'pending' && (
        <Alert type="warning" icon={Hourglass}>
          <b>Waiting for administrator approval.</b> You are signed in, but every feature stays disabled until an administrator approves your account. This page refreshes automatically.
        </Alert>
      )}
      {user.state === 'expired' && (
        <div class="stack-v">
          <Alert type="danger" icon={TicketIcon}>
            <b>Your account expired {timeAgo(user.expiresAt)}.</b> All features are disabled. Enter a license key to reactivate it, or ask an administrator to renew your account.
          </Alert>
          <div class="row">
            <div style={{ flex: '1 1 320px', maxWidth: 420 }}>
              <Input icon={TicketIcon} placeholder="DE-XXXXX-XXXXX-XXXXX-XXXXX" value={key} onInput={setKey} onKeyDown={(e) => e.key === 'Enter' && key && redeem()} />
            </div>
            <Button variant="primary" icon={ShieldCheck} loading={busy} disabled={!key} onClick={redeem}>
              Activate license
            </Button>
          </div>
        </div>
      )}
      {user.state === 'totp_required' && (
        <Alert type="warning" icon={Shield}>
          <b>Two-factor authentication is required.</b> Your administrator requires an authenticator app for every account.{' '}
          <Link href="/app/account#security">Set it up now</Link> to unlock DockElement.
        </Alert>
      )}
    </div>
  );
}

export function Shell({ path, children }) {
  const { user, sidebarCollapsed, envId } = useApp();
  const locked = !isActive(user) && !path.startsWith('/app/account');

  useEffect(() => {
    let stop = false;
    const check = async (background) => {
      if (background && document.visibilityState !== 'visible') return;
      try {
        const d = await api.get('/api/docker/status');
        if (!stop) appStore.set({ docker: d });
      } catch {
        if (!stop) appStore.set({ docker: null });
      }
    };
    if (isActive(user)) check(false);
    const t = setInterval(() => isActive(appStore.get().user) && check(true), 20000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [user && user.state, envId]);

  useEffect(() => {
    if (!isActive(user)) return undefined;
    loadEnvironments();
    const t = setInterval(() => document.visibilityState === 'visible' && loadEnvironments(), 30000);
    return () => clearInterval(t);
  }, [user && user.state]);

  // Locked accounts poll their own status so approval/renewal unlocks the UI without a reload.
  useEffect(() => {
    if (!user || user.state === 'active') return undefined;
    const t = setInterval(refreshMe, 15000);
    return () => clearInterval(t);
  }, [user && user.state]);

  useEffect(() => {
    if (user && !user.tourDone) {
      const t = setTimeout(() => appStore.set({ tourOpen: true }), 700);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [user && user.id]);

  return (
    <div class="shell">
      <Header />
      <div class={`body ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <Sidebar path={path} key={`sb-${envId}`} />
        <main class="main">
          <LockBanner user={user} />
          <div class={locked ? 'locked' : ''} aria-disabled={locked} key={`main-${envId}`}>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
