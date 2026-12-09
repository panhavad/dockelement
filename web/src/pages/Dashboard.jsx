import { LayoutDashboard, Layers, Container, Package, HardDrive, Network, Server, Cpu, MemoryStick, Cloud, CirclePlus, Activity, TriangleAlert, Globe, RadioTower, ArrowRightLeft } from 'lucide-preact';
import { useApi, useApp, currentEnv, setEnv, toast } from '../state.js';
import { envStatusColor } from '../components/Layout.jsx';
import { Link, navigate } from '../router.jsx';
import { Card, Badge, Button, Empty, Alert, GitHubIcon } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { formatBytes, timeAgo, containerName, stateColor } from '../util.js';

function Stat({ icon: Icon, label, value, sub, href, color }) {
  return (
    <Link href={href} class="card stat">
      <div class="stat-icon" style={color ? { background: `var(--${color}-soft)`, color: `var(--${color})` } : undefined}>
        <Icon size={21} />
      </div>
      <div>
        <div class="stat-value">{value ?? '-'}</div>
        <div class="stat-label">{label}</div>
        {sub && <div class="stat-sub">{sub}</div>}
      </div>
    </Link>
  );
}

export function Dashboard() {
  const app = useApp();
  const { docker } = app;
  const env = currentEnv(app);
  const info = useApi('/api/docker/info', { interval: 15000 });
  const containers = useApi('/api/docker/containers/json?all=1', { interval: 10000 });
  const images = useApi('/api/docker/images/json', { interval: 30000 });
  const volumes = useApi('/api/docker/volumes', { interval: 30000 });
  const networks = useApi('/api/docker/networks', { interval: 30000 });
  const stacks = useApi('/api/stacks', { interval: 10000 });
  useRefresh(() => [info, containers, images, volumes, networks, stacks].forEach((x) => x.reload(true)));

  const cs = containers.data || [];
  const running = cs.filter((c) => c.State === 'running').length;
  const stopped = cs.filter((c) => c.State !== 'running').length;
  const st = ((stacks.data && stacks.data.stacks) || []).filter((s) => (s.envId || 'local') === env.id);
  const i = info.data;
  const imgSize = (images.data || []).reduce((a, x) => a + (x.Size || 0), 0);
  const recent = [...cs].sort((a, b) => b.Created - a.Created).slice(0, 6);

  return (
    <div class="page">
      <PageHead
        icon={LayoutDashboard}
        crumbs={[{ label: env.name, href: '/app/environments' }]}
        title="Dashboard"
        actions={
          <Button variant="primary" icon={CirclePlus} onClick={() => navigate('/app/stacks/new')}>
            Deploy a stack
          </Button>
        }
      />
      {docker && !docker.reachable && (
        <Alert type="danger" icon={TriangleAlert}>
          {env.type === 'edge' ? (
            <>
              <b>{env.name} is not reachable.</b> {docker.error || 'Check that the edge agent is running and published at'} <code>{env.url}</code>. <Link href="/app/environments">Open environments</Link>
            </>
          ) : (
            <>
              <b>Docker engine is not reachable</b> at <code>{docker.host}</code>. Mount the Docker socket into the DockElement container or set <code>DOCKER_HOST</code>.
            </>
          )}
        </Alert>
      )}
      <div class="grid grid-4">
        <Stat icon={Layers} label="Stacks" value={st.length} sub={`${st.filter((s) => s.status === 'error').length} with errors · ${st.filter((s) => s.source === 'git').length} from Git`} href="/app/stacks" />
        <Stat icon={Container} label="Containers" value={cs.length} sub={`${running} running · ${stopped} stopped`} href="/app/containers" color="success" />
        <Stat icon={Package} label="Images" value={images.data ? images.data.length : null} sub={formatBytes(imgSize)} href="/app/images" color="warning" />
        <Stat icon={HardDrive} label="Volumes" value={volumes.data ? (volumes.data.Volumes || []).length : null} sub={`${networks.data ? networks.data.length : '-'} networks`} href="/app/volumes" />
      </div>
      <div class="grid grid-2">
        <Card title="Engine" icon={Server} hint={i ? i.Name : ''}>
          {i ? (
            <dl class="kv">
              <dt>Version</dt>
              <dd>{i.ServerVersion}</dd>
              <dt>Operating system</dt>
              <dd>{i.OperatingSystem}</dd>
              <dt>
                <span class="row" style={{ gap: 6 }}>
                  <Cpu size={14} /> CPUs
                </span>
              </dt>
              <dd>{i.NCPU}</dd>
              <dt>
                <span class="row" style={{ gap: 6 }}>
                  <MemoryStick size={14} /> Memory
                </span>
              </dt>
              <dd>{formatBytes(i.MemTotal)}</dd>
              <dt>Storage driver</dt>
              <dd>{i.Driver}</dd>
              <dt>Kernel</dt>
              <dd>{i.KernelVersion}</dd>
            </dl>
          ) : (
            <Empty icon={Server} title={info.error ? 'Engine unavailable' : 'Loading...'}>
              {info.error && info.error.message}
            </Empty>
          )}
        </Card>
        <Card title="Stacks" icon={Layers} actions={<Link href="/app/stacks" class="btn btn-sm btn-plain">View all</Link>} bodyClass="">
          {st.length === 0 ? (
            <Empty icon={Layers} title="No stacks yet">
              <Link href="/app/stacks/new">Deploy your first stack</Link>
            </Empty>
          ) : (
            <table class="table">
              <tbody>
                {st.slice(0, 6).map((s) => {
                  const own = cs.filter((c) => c.Labels && c.Labels['com.docker.compose.project'] === s.name);
                  const r = own.filter((c) => c.State === 'running').length;
                  return (
                    <tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/app/stacks/${s.id}`)}>
                      <td class="name-cell">
                        <span class="row" style={{ gap: 6 }}>
                          {s.source === 'git' ? <GitHubIcon size={14} /> : <Layers size={14} />}
                          {s.name}
                        </span>
                      </td>
                      <td>
                        <Badge color={s.status === 'error' ? 'red' : r && r === own.length ? 'green' : r ? 'amber' : ''}>
                          {s.status === 'error' ? 'Error' : s.status === 'deploying' ? 'Deploying' : `${r}/${own.length} running`}
                        </Badge>
                      </td>
                      <td>{s.url ? <span class="row small" style={{ gap: 4 }}><Globe size={13} />{s.url.replace('https://', '')}</span> : <span class="muted small">Not published</span>}</td>
                      <td class="muted small num">{s.lastDeployAt ? timeAgo(s.lastDeployAt) : 'never'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card title="Environments" icon={RadioTower} hint={`${app.environments.length} connected`} bodyClass="" actions={<Link href="/app/environments" class="btn btn-sm btn-plain">Manage</Link>}>
        <table class="table">
          <tbody>
            {app.environments.map((e) => (
              <tr key={e.id}>
                <td class="name-cell">
                  <span class="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                    <span class={`dot ${envStatusColor(e)}`} />
                    {e.type === 'local' ? <Server size={14} /> : <RadioTower size={14} />}
                    {e.name}
                  </span>
                </td>
                <td class="small text-2">{e.type === 'local' ? 'Local engine' : e.status && e.status.online ? `Online · ${e.status.hostname}` : 'Offline'}</td>
                <td class="small text-2">{e.type === 'edge' && e.status && e.status.dockerVersion ? `Docker ${e.status.dockerVersion} · ${e.status.running}/${e.status.containers} running` : ''}</td>
                <td class="small text-2">{e.stacks} stack(s)</td>
                <td class="actions">
                  {e.id === env.id ? <Badge color="blue" plain>current</Badge> : (
                    <Button size="sm" variant="soft" icon={ArrowRightLeft} onClick={() => { setEnv(e.id); toast(`Switched to ${e.name}`, 'info', 2500); }}>Switch</Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Recently created containers" icon={Activity} bodyClass="" actions={<Link href="/app/containers" class="btn btn-sm btn-plain">View all</Link>}>
        <table class="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>State</th>
              <th>Image</th>
              <th>Stack</th>
              <th class="num">Created</th>
            </tr>
          </thead>
          <tbody>
            {recent.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <Empty icon={Container} title="No containers" />
                </td>
              </tr>
            ) : (
              recent.map((c) => (
                <tr key={c.Id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/app/containers/${c.Id}`)}>
                  <td class="name-cell">{containerName(c)}</td>
                  <td>
                    <Badge color={stateColor(c.State)}>{c.State}</Badge>
                  </td>
                  <td class="mono small">{c.Image}</td>
                  <td>{(c.Labels || {})['com.docker.compose.project'] || <span class="muted">-</span>}</td>
                  <td class="num muted">{timeAgo(c.Created)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
      <div class="grid grid-2">
        <Card title="Sources" icon={GitHubIcon}>
          <div class="text-2">Connect GitHub accounts to browse repositories and deploy stacks from any branch, with automatic polling.</div>
          <div style={{ marginTop: 10 }}>
            <Link href="/app/sources" class="btn btn-soft btn-sm">
              <GitHubIcon size={14} /> Manage sources
            </Link>
          </div>
        </Card>
        <Card title="Tunnels" icon={Cloud}>
          <div class="text-2">Publish stacks on your own domain with Cloudflare Tunnel. No open ports on the host are required.</div>
          <div style={{ marginTop: 10 }}>
            <Link href="/app/tunnels" class="btn btn-soft btn-sm">
              <Cloud size={14} /> Manage tunnels
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
