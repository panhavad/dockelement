import { Layers, Cloud, RefreshCw, ShieldCheck, Container, Users, LogIn, Rocket, ArrowRight, Gauge, Globe, Moon, Sun } from 'lucide-preact';
import { Link } from '../router.jsx';
import { Logo, GitHubIcon, IconButton } from '../components/ui.jsx';
import { useApp, setTheme } from '../state.js';
import { formatDate } from '../util.js';

const FEATURES = [
  { icon: Layers, title: 'Compose stacks', body: 'Deploy, update, stop and remove Docker Compose stacks from a built-in editor with live validation and environment variables.' },
  { icon: GitHubIcon, title: 'Git sources', body: 'Connect several GitHub accounts with a token, browse repositories and branches, and deploy any compose file in a few clicks.' },
  { icon: RefreshCw, title: 'Polling deploys', body: 'DockElement watches your branch and redeploys automatically when a new commit arrives. Webhooks are supported too.' },
  { icon: Cloud, title: 'Cloudflare Tunnel publishing', body: 'Pick a tunnel and a hostname on the stack and it is reachable over HTTPS right after deploy. DNS and ingress are managed for you.' },
  { icon: Container, title: 'Containers and resources', body: 'Inspect containers, stream logs, check CPU and memory, and manage images, networks and volumes.' },
  { icon: ShieldCheck, title: 'Secure by default', body: 'Two-factor authentication, Google sign-in, admin approvals, expiring accounts and license keys. Secrets are encrypted at rest.' },
];

export function Landing() {
  const { user, authState, theme } = useApp();
  return (
    <div class="landing">
      <nav class="landing-nav">
        <div class="brand">
          <Logo size={28} />
          DockElement
        </div>
        <div class="row">
          <IconButton icon={theme === 'dark' ? Sun : Moon} title="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
          {user ? (
            <Link href="/app" class="btn btn-primary">
              <Gauge size={15} />
              Open dashboard
            </Link>
          ) : (
            <Link href="/login" class="btn btn-soft">
              <LogIn size={15} />
              Sign in
            </Link>
          )}
        </div>
      </nav>
      <section class="hero">
        <h1>
          Ship Docker stacks <span>without the weight.</span>
        </h1>
        <p>DockElement is a fast, lightweight control panel for Docker. The server stays tiny; your browser does the heavy lifting. Deploy from Git, keep stacks up to date automatically and publish them through Cloudflare Tunnel.</p>
        <div class="row">
          <Link href={user ? '/app' : '/login'} class="btn btn-primary">
            <Rocket size={16} />
            {user ? 'Go to dashboard' : authState && !authState.hasUsers ? 'Set up DockElement' : 'Get started'}
          </Link>
          <a href="#features" class="btn btn-outline">
            <ArrowRight size={16} />
            See features
          </a>
        </div>
      </section>
      <section class="features" id="features">
        {FEATURES.map((f) => (
          <div class="card feature" key={f.title}>
            <div class="stat-icon">
              <f.icon size={20} />
            </div>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
          </div>
        ))}
      </section>
      <section class="card flow">
        <div class="section-title" style={{ justifyContent: 'center', marginBottom: 14 }}>
          From commit to public URL
        </div>
        <div class="flow-steps">
          <span class="flow-step">
            <GitHubIcon /> Push to GitHub
          </span>
          <ArrowRight size={16} class="muted" />
          <span class="flow-step">
            <RefreshCw size={16} /> Polling detects commit
          </span>
          <ArrowRight size={16} class="muted" />
          <span class="flow-step">
            <Layers size={16} /> Compose redeploys
          </span>
          <ArrowRight size={16} class="muted" />
          <span class="flow-step">
            <Cloud size={16} /> Tunnel route updated
          </span>
          <ArrowRight size={16} class="muted" />
          <span class="flow-step">
            <Globe size={16} /> Live on your hostname
          </span>
        </div>
      </section>
      <footer class="landing-foot">
        <span class="row" style={{ justifyContent: 'center' }}>
          <Users size={13} /> DockElement v{(authState && authState.version) || __APP_VERSION__} · Built {formatDate((authState && authState.buildTime) || __BUILD_TIME__)}
        </span>
      </footer>
    </div>
  );
}
