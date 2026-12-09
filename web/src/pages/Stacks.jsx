import { useMemo, useState } from 'preact/hooks';
import { Layers, CirclePlus, Rocket, Square, Play, Trash2, Globe, RefreshCw, Pencil, Timer, Boxes } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, useApp, currentEnv } from '../state.js';
import { Link, navigate } from '../router.jsx';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, GitHubIcon, confirmDialog } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { timeAgo } from '../util.js';

export function stackHealth(stack, containers) {
  const own = containers.filter((c) => c.Labels && c.Labels['com.docker.compose.project'] === stack.name);
  const running = own.filter((c) => c.State === 'running').length;
  if (stack.status === 'deploying') return { color: 'blue', text: 'Deploying', running, total: own.length };
  if (stack.status === 'error') return { color: 'red', text: 'Error', running, total: own.length };
  if (!own.length) return { color: '', text: stack.status === 'created' ? 'Not deployed' : 'Down', running, total: 0 };
  if (running === own.length) return { color: 'green', text: `${running}/${own.length} running`, running, total: own.length };
  if (running) return { color: 'amber', text: `${running}/${own.length} running`, running, total: own.length };
  return { color: 'red', text: 'Stopped', running, total: own.length };
}

export function StacksList() {
  const app = useApp();
  const env = currentEnv(app);
  const stacks = useApi('/api/stacks', { interval: 5000 });
  const containers = useApi('/api/docker/containers/json?all=1', { interval: 8000 });
  const [q, setQ] = useState('');
  const [busy, run] = useAction();
  useRefresh(() => {
    stacks.reload(true);
    containers.reload(true);
  });
  const cs = containers.data || [];
  const envStacks = ((stacks.data && stacks.data.stacks) || []).filter((s) => (s.envId || 'local') === env.id);
  const list = envStacks.filter((s) => !q || s.name.includes(q.toLowerCase()) || (s.git && (s.git.repo || s.git.url || '').toLowerCase().includes(q.toLowerCase())));
  const managed = new Set(envStacks.map((s) => s.name));
  const external = useMemo(() => {
    const map = new Map();
    for (const c of cs) {
      const p = c.Labels && c.Labels['com.docker.compose.project'];
      if (!p || managed.has(p)) continue;
      const e = map.get(p) || { name: p, total: 0, running: 0 };
      e.total++;
      if (c.State === 'running') e.running++;
      map.set(p, e);
    }
    return [...map.values()];
  }, [cs, stacks.data]);

  const act = (s, action) =>
    run(`${s.id}:${action}`, async () => {
      if (action === 'deploy') await api.post(`/api/stacks/${s.id}/deploy`);
      else await api.post(`/api/stacks/${s.id}/${action}`);
      stacks.reload(true);
      containers.reload(true);
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
    }, action === 'deploy' ? `Deployment of ${s.name} started` : `Stack ${s.name}: ${action} done`);

  const remove = async (s) => {
    const ok = await confirmDialog({ title: `Delete stack ${s.name}?`, message: 'All containers of this stack will be stopped and removed. Linked tunnel routes and DNS records are removed too.', confirmText: 'Delete stack', danger: true, checkbox: 'Also remove named volumes (data loss)', confirmIcon: Trash2 });
    if (!ok) return;
    await run(`${s.id}:delete`, async () => {
      await api.del(`/api/stacks/${s.id}${ok.checked ? '?volumes=1' : ''}`);
      stacks.reload(true);
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
    }, `Stack ${s.name} deleted`);
  };

  const columns = [
    {
      key: 'name',
      label: 'Name',
      render: (s) => (
        <span class="name-cell">
          <Link href={`/app/stacks/${s.id}`}>{s.name}</Link>
          <small>Created by {s.createdBy}</small>
        </span>
      ),
    },
    {
      key: 'source',
      label: 'Source',
      sort: (s) => s.source,
      render: (s) =>
        s.source === 'git' ? (
          <span class="row small" style={{ gap: 6 }}>
            <GitHubIcon size={14} />
            <span class="mono">{s.git.repo || s.git.url}</span>
            <Badge plain>{s.git.branch}</Badge>
            {s.git.commit && <span class="muted mono">{s.git.commit.slice(0, 7)}</span>}
          </span>
        ) : (
          <span class="row small" style={{ gap: 6 }}>
            <Pencil size={13} /> Web editor
          </span>
        ),
    },
    {
      key: 'status',
      label: 'Status',
      sort: (s) => stackHealth(s, cs).text,
      render: (s) => {
        const h = stackHealth(s, cs);
        return <Badge color={h.color} title={s.error}>{h.text}</Badge>;
      },
    },
    {
      key: 'polling',
      label: 'Auto update',
      sort: (s) => (s.polling && s.polling.enabled ? 1 : 0),
      render: (s) => (s.polling && s.polling.enabled ? <span class="row small" style={{ gap: 4 }}><Timer size={13} /> every {Math.round(s.polling.intervalSec / 60) || 1} min</span> : <span class="muted small">Off</span>),
    },
    {
      key: 'url',
      label: 'Public URL',
      render: (s) =>
        s.url ? (
          <a href={s.url} target="_blank" rel="noopener noreferrer" class="row small" style={{ gap: 4 }}>
            <Globe size={13} />
            {s.url.replace('https://', '')}
          </a>
        ) : (
          <span class="muted small">-</span>
        ),
    },
    { key: 'lastDeployAt', label: 'Last deploy', sort: (s) => s.lastDeployAt || '', render: (s) => <span class="small text-2">{s.lastDeployAt ? timeAgo(s.lastDeployAt) : 'never'}</span> },
    {
      key: 'actions',
      label: '',
      class: 'actions',
      sort: false,
      render: (s) => {
        const h = stackHealth(s, cs);
        return (
          <span class="row" style={{ gap: 2, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
            <IconButton size="sm" variant="primary" icon={Rocket} title="Redeploy" loading={busy === `${s.id}:deploy`} disabled={s.busy || s.status === 'deploying'} onClick={() => act(s, 'deploy')} />
            {h.running ? (
              <IconButton size="sm" icon={Square} title="Stop" loading={busy === `${s.id}:stop`} disabled={s.busy} onClick={() => act(s, 'stop')} />
            ) : (
              <IconButton size="sm" variant="success" icon={Play} title="Start" loading={busy === `${s.id}:start`} disabled={s.busy || !h.total} onClick={() => act(s, 'start')} />
            )}
            <IconButton size="sm" icon={Pencil} title="Edit" onClick={() => navigate(`/app/stacks/${s.id}`)} />
            <IconButton size="sm" variant="danger" icon={Trash2} title="Delete" loading={busy === `${s.id}:delete`} disabled={s.busy} onClick={() => remove(s)} />
          </span>
        );
      },
    },
  ];

  return (
    <div class="page">
      <PageHead
        icon={Layers}
        crumbs={[{ label: env.name, href: '/app/environments' }]}
        title="Stacks"
        actions={
          <Button variant="primary" icon={CirclePlus} onClick={() => navigate('/app/stacks/new')}>
            Add stack
          </Button>
        }
      />
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 320 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Search stacks or repositories" />
          </div>
          <span class="spacer" />
          <IconButton icon={RefreshCw} title="Refresh" onClick={() => stacks.reload()} />
        </div>
        <DataTable
          columns={columns}
          rows={list}
          rowKey={(s) => s.id}
          initialSort={{ key: 'name', dir: 1 }}
          empty={
            <Empty icon={Layers} title={stacks.loading ? 'Loading stacks...' : 'No stacks yet'}>
              Deploy a Compose stack from the editor or a Git repository. <Link href="/app/stacks/new">Add a stack</Link>
            </Empty>
          }
        />
      </Card>
      {external.length > 0 && (
        <Card title="Unmanaged compose projects" icon={Boxes} hint="Detected on the engine but not created by DockElement" bodyClass="">
          <table class="table">
            <tbody>
              {external.map((e) => (
                <tr key={e.name}>
                  <td class="name-cell">{e.name}</td>
                  <td>
                    <Badge color={e.running === e.total ? 'green' : e.running ? 'amber' : 'red'}>
                      {e.running}/{e.total} running
                    </Badge>
                  </td>
                  <td class="actions">
                    <Link href={`/app/containers?stack=${encodeURIComponent(e.name)}`} class="btn btn-sm btn-plain">
                      View containers
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
