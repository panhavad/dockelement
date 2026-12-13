import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './styles.css';
import { api, onApiFailure } from './api.js';
import { appStore, useApp } from './state.js';
import { useLocation, matchPath, navigate } from './router.jsx';
import { Shell, refreshMe } from './components/Layout.jsx';
import { Tour } from './components/Tour.jsx';
import { Toasts, ConfirmHost, Spinner } from './components/ui.jsx';
import { Landing } from './pages/Landing.jsx';
import { Login } from './pages/Login.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { Overview } from './pages/Overview.jsx';
import { StacksList } from './pages/Stacks.jsx';
import { StackEditor } from './pages/StackEditor.jsx';
import { Containers, ContainerDetail } from './pages/Containers.jsx';
import { Images } from './pages/Images.jsx';
import { Networks } from './pages/Networks.jsx';
import { Volumes } from './pages/Volumes.jsx';
import { Sources } from './pages/Sources.jsx';
import { Tunnels } from './pages/Tunnels.jsx';
import { Account } from './pages/Account.jsx';
import { Environments } from './pages/Environments.jsx';
import { AdminUsers, AdminLicenses, AdminSettings, AdminActivity } from './pages/Admin.jsx';
import { NotFound } from './pages/NotFound.jsx';

document.documentElement.dataset.theme = appStore.get().theme;

const APP_ROUTES = [
  ['/app', Dashboard],
  ['/app/overview', Overview],
  ['/app/stacks', StacksList],
  ['/app/stacks/new', StackEditor],
  ['/app/stacks/:id', StackEditor],
  ['/app/containers', Containers],
  ['/app/containers/:id', ContainerDetail],
  ['/app/images', Images],
  ['/app/networks', Networks],
  ['/app/volumes', Volumes],
  ['/app/sources', Sources],
  ['/app/tunnels', Tunnels],
  ['/app/account', Account],
  ['/app/environments', Environments],
  ['/app/admin/users', AdminUsers, true],
  ['/app/admin/licenses', AdminLicenses, true],
  ['/app/admin/settings', AdminSettings, true],
  ['/app/admin/activity', AdminActivity, true],
];

let lastMeRefresh = 0;
onApiFailure((err) => {
  if (err.status === 401) {
    if (appStore.get().user) {
      appStore.set({ user: null });
      navigate('/login');
    }
  } else if (Date.now() - lastMeRefresh > 5000) {
    lastMeRefresh = Date.now();
    refreshMe();
  }
});

/** Reloads the page as soon as the server runs a newer build, so users never sit on stale assets. */
function useVersionWatch() {
  const [updating, setUpdating] = useState(false);
  useEffect(() => {
    if (__BUILD_ID__ === 'dev') return undefined;
    const check = async () => {
      try {
        const v = await api.get('/api/version');
        if (v.buildId && v.buildId !== __BUILD_ID__) {
          setUpdating(true);
          setTimeout(() => location.reload(), 1200);
        }
      } catch { /* offline */ }
    };
    const onVis = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVis);
    const t = setInterval(check, 60000);
    check();
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return updating;
}

function App() {
  const { path } = useLocation();
  const { user, authState } = useApp();
  const [ready, setReady] = useState(false);
  const updating = useVersionWatch();

  useEffect(() => {
    (async () => {
      const [state] = await Promise.all([api.get('/api/auth/state').catch(() => null), refreshMe()]);
      appStore.set({ authState: state });
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (path === '/' && authState && !authState.landingEnabled) navigate(user ? '/app' : '/login', { replace: true });
    else if (path.startsWith('/app') && !user) navigate(`/login${path !== '/app' ? `?next=${encodeURIComponent(path)}` : ''}`, { replace: true });
    else if (path === '/login' && user && !new URLSearchParams(location.search).get('totp')) navigate('/app', { replace: true });
  }, [ready, path, user, authState]);

  let content;
  if (!ready) {
    content = (
      <div class="auth-page">
        <Spinner size={26} />
      </div>
    );
  } else if (path === '/' && authState && authState.landingEnabled) content = <Landing />;
  else if (path === '/login') content = <Login />;
  else if (path.startsWith('/app') && user) {
    let page = <NotFound />;
    for (const [pattern, Comp, adminOnly] of APP_ROUTES) {
      const params = matchPath(pattern, path);
      if (params) {
        page = adminOnly && user.role !== 'admin' ? <NotFound /> : <Comp {...params} key={path} />;
        break;
      }
    }
    content = <Shell path={path}>{page}</Shell>;
  } else if (path.startsWith('/app') || path === '/') content = null;
  else content = <NotFound standalone />;

  return (
    <>
      {updating && <div class="update-bar">A new version of DockElement is available. Updating...</div>}
      {content}
      <Tour />
      <ConfirmHost />
      <Toasts />
    </>
  );
}

render(<App />, document.getElementById('app'));
