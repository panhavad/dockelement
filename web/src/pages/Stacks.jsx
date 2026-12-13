import { useEffect, useState } from 'preact/hooks';
import { Layers, CirclePlus, Rocket, Square, Play, Trash2, Globe, RefreshCw, Pencil, Timer, Boxes, Import, Unlink, FileCode, TriangleAlert, Lock, ArrowRightLeft } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, useApp, currentEnv, toast, runBulk } from '../state.js';
import { Link, navigate } from '../router.jsx';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, GitHubIcon, Modal, Alert, Spinner, confirmDialog, BulkBar } from '../components/ui.jsx';
import { CodeEditor } from '../components/CodeEditor.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { MigrateModal } from '../components/Migrate.jsx';
import { timeAgo } from '../util.js';

function ImportStackModal({ project, onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [compose, setCompose] = useState('');
  const [redeploy, setRedeploy] = useState(false);
  const [busy, run] = useAction();

  useEffect(() => {
    api
      .get(`/api/stacks/discovered/${encodeURIComponent(project.name)}`)
      .then((p) => {
        setPreview(p);
        setCompose(p.compose);
      })
      .catch((err) => setError(err.message));
  }, [project.name]);

  const submit = () =>
    run('import', async () => {
      const { stack } = await api.post('/api/stacks/import', { project: project.name, compose, redeploy });
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
      toast.success(redeploy ? `${project.name} imported, redeploying from the new definition` : `${project.name} is now managed by DockElement`);
      onDone(stack);
    });

  return (
    <Modal
      title={`Import ${project.name}`}
      icon={Import}
      wide
      onClose={onClose}
      footer={
        <>
          <label class="row small" style={{ cursor: 'pointer', marginRight: 'auto' }} title="Off: the running containers are adopted as they are. On: they are recreated from the file below.">
            <input type="checkbox" checked={redeploy} onChange={(e) => setRedeploy(e.currentTarget.checked)} />
            Redeploy now from this file (recreates the containers)
          </label>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Import} loading={busy === 'import'} disabled={!preview || !compose.trim()} onClick={submit}>
            Import stack
          </Button>
        </>
      }
    >
      {error && <Alert type="danger">{error}</Alert>}
      {!preview && !error && (
        <div class="row text-2" style={{ gap: 8 }}>
          <Spinner /> Reading the containers of {project.name}...
        </div>
      )}
      {preview && (
        <>
          <Alert type="info">
            DockElement takes over the compose project <b>{project.name}</b> ({project.running}/{project.total} running) under the same name. The containers keep running; afterwards you can start, stop,
            redeploy, edit, link a Git source or publish through a tunnel like any other stack. Volumes and bind-mounted data are reused.
          </Alert>
          {(preview.configFiles || preview.workingDir) && (
            <div class="small text-2" style={{ display: 'flex', gap: 6, alignItems: 'flex-start', margin: '8px 0' }}>
              <FileCode size={14} style={{ flex: 'none', marginTop: 2 }} />
              <span>
                Originally deployed from <span class="mono">{preview.configFiles || preview.workingDir}</span>. The definition below was rebuilt from the running containers; review it before redeploying.
              </span>
            </div>
          )}
          {preview.warnings.map((w) => (
            <Alert key={w} type="warning" icon={TriangleAlert}>{w}</Alert>
          ))}
          <CodeEditor value={compose} onInput={setCompose} minHeight={320} />
        </>
      )}
    </Modal>
  );
}

export function stackHealth(stack, containers) {
  const own = containers.filter((c) => c.Labels && c.Labels['com.docker.compose.project'] === stack.name);
  const running = own.filter((c) => c.State === 'running').length;
  if (stack.status === 'deploying') return { color: 'blue', text: 'Deploying', running, total: own.length };
  if (stack.status === 'migrating') return { color: 'blue', text: 'Moving', running, total: own.length };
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
  const discovered = useApi('/api/stacks/discovered', { interval: 15000 });
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(null);
  const [moving, setMoving] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [pickedExt, setPickedExt] = useState(new Set());
  const [busy, run] = useAction();
  useRefresh(() => {
    stacks.reload(true);
    containers.reload(true);
    discovered.reload(true);
  });
  const cs = containers.data || [];
  const envStacks = ((stacks.data && stacks.data.stacks) || []).filter((s) => (s.envId || 'local') === env.id);
  const list = envStacks.filter((s) => !q || s.name.includes(q.toLowerCase()) || (s.git && (s.git.repo || s.git.url || '').toLowerCase().includes(q.toLowerCase())));
  const managed = new Set(envStacks.map((s) => s.name));
  const external = ((discovered.data && discovered.data.projects) || []).filter((p) => !managed.has(p.name));

  const release = async (s) => {
    const ok = await confirmDialog({
      title: `Stop managing ${s.name}?`,
      message: 'DockElement forgets this stack but leaves its containers, volumes, files and tunnel routes untouched. It appears again under unmanaged compose projects, where you can import it later.',
      confirmText: 'Stop managing',
      confirmIcon: Unlink,
    });
    if (!ok) return;
    await run(`${s.id}:release`, async () => {
      await api.post(`/api/stacks/${s.id}/release`);
      stacks.reload(true);
      discovered.reload(true);
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
    }, `${s.name} is no longer managed by DockElement`);
  };

  const act = (s, action) =>
    run(`${s.id}:${action}`, async () => {
      if (action === 'deploy') await api.post(`/api/stacks/${s.id}/deploy`);
      else await api.post(`/api/stacks/${s.id}/${action}`);
      stacks.reload(true);
      containers.reload(true);
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
    }, action === 'deploy' ? `Deployment of ${s.name} started` : `Stack ${s.name}: ${action} done`);

  const picked = list.filter((s) => selected.has(s.id) && !s.busy);
  const afterBulk = () => {
    stacks.reload(true);
    containers.reload(true);
    discovered.reload(true);
    window.dispatchEvent(new CustomEvent('de-stacks-changed'));
  };
  const bulk = (action, done) =>
    run('bulk', async () => {
      await runBulk(picked, (s) => api.post(`/api/stacks/${s.id}/${action}`), { done, name: (s) => s.name });
      setSelected(new Set());
      afterBulk();
    });
  const bulkDelete = async () => {
    const ok = await confirmDialog({ title: `Delete ${picked.length} stack(s)?`, message: `${picked.map((s) => s.name).join(', ')}. Their containers are stopped and removed; linked tunnel routes and DNS records are removed too.`, confirmText: 'Delete stacks', danger: true, checkbox: 'Also remove named volumes (data loss)', confirmIcon: Trash2 });
    if (!ok) return;
    await run('bulk', async () => {
      await runBulk(picked, (s) => api.del(`/api/stacks/${s.id}${ok.checked ? '?volumes=1' : ''}`), { done: 'Stacks deleted', name: (s) => s.name });
      setSelected(new Set());
      afterBulk();
    });
  };

  const importable = external.filter((e) => e.importable);
  const extPicked = importable.filter((e) => pickedExt.has(e.name));
  const toggleExt = (name) => setPickedExt((p) => {
    const n = new Set(p);
    if (n.has(name)) n.delete(name);
    else n.add(name);
    return n;
  });
  const bulkImport = async () => {
    const ok = await confirmDialog({ title: `Import ${extPicked.length} project(s)?`, message: `${extPicked.map((e) => e.name).join(', ')} become managed stacks under the same names. Their containers keep running untouched; the compose file is rebuilt from the running containers (open a stack afterwards to review it).`, confirmText: 'Import', confirmIcon: Import });
    if (!ok) return;
    await run('bulk-import', async () => {
      await runBulk(extPicked, async (e) => {
        const p = await api.get(`/api/stacks/discovered/${encodeURIComponent(e.name)}`);
        await api.post('/api/stacks/import', { project: e.name, compose: p.compose, redeploy: false });
      }, { done: 'Projects imported', name: (e) => e.name });
      setPickedExt(new Set());
      afterBulk();
    });
  };

  const remove = async (s) => {
    const ok = await confirmDialog({ title: `Delete stack ${s.name}?`, message: 'All containers of this stack will be stopped and removed. Linked tunnel routes and DNS records are removed too.', confirmText: 'Delete stack', danger: true, checkbox: 'Also remove named volumes (data loss)', confirmIcon: Trash2 });
    if (!ok) return;
    await run(`${s.id}:delete`, async () => {
      await api.del(`/api/stacks/${s.id}${ok.checked ? '?volumes=1' : ''}`);
      stacks.reload(true);
      discovered.reload(true);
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
          <small>{s.importedAt ? 'Imported' : 'Created'} by {s.createdBy}</small>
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
            <IconButton size="sm" icon={ArrowRightLeft} title="Move to another environment" disabled={s.busy || s.status === 'deploying'} onClick={() => setMoving(s)} />
            <IconButton size="sm" icon={Unlink} title="Stop managing (keep containers running)" loading={busy === `${s.id}:release`} disabled={s.busy} onClick={() => release(s)} />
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
          <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
            <Button size="sm" variant="primary" icon={Rocket} loading={busy === 'bulk'} onClick={() => bulk('deploy', 'Deployments started')}>Redeploy</Button>
            <Button size="sm" variant="success" icon={Play} disabled={!!busy} onClick={() => bulk('start', 'Stacks started')}>Start</Button>
            <Button size="sm" icon={Square} disabled={!!busy} onClick={() => bulk('stop', 'Stacks stopped')}>Stop</Button>
            <Button size="sm" variant="danger" icon={Trash2} disabled={!!busy} onClick={bulkDelete}>Delete</Button>
          </BulkBar>
          <IconButton icon={RefreshCw} title="Refresh" onClick={() => stacks.reload()} />
        </div>
        <DataTable
          columns={columns}
          rows={list}
          rowKey={(s) => s.id}
          selectable
          selected={selected}
          onSelect={setSelected}
          canSelect={(s) => !s.busy}
          initialSort={{ key: 'name', dir: 1 }}
          empty={
            <Empty icon={Layers} title={stacks.loading ? 'Loading stacks...' : 'No stacks yet'}>
              Deploy a Compose stack from the editor or a Git repository. <Link href="/app/stacks/new">Add a stack</Link>
            </Empty>
          }
        />
      </Card>
      {external.length > 0 && (
        <Card
          title="Unmanaged compose projects"
          icon={Boxes}
          hint={extPicked.length ? '' : 'Found on the engine - import to manage here'}
          actions={
            <BulkBar count={extPicked.length} onClear={() => setPickedExt(new Set())}>
              <Button size="sm" variant="primary" icon={Import} loading={busy === 'bulk-import'} onClick={bulkImport}>Import</Button>
            </BulkBar>
          }
          bodyClass=""
        >
          <table class="table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input type="checkbox" aria-label="Select all" disabled={!importable.length} checked={importable.length > 0 && extPicked.length === importable.length} onChange={() => setPickedExt(extPicked.length === importable.length ? new Set() : new Set(importable.map((e) => e.name)))} />
                </th>
                <th>Project</th>
                <th>Containers</th>
                <th class="actions" />
              </tr>
            </thead>
            <tbody>
              {external.map((e) => (
                <tr key={e.name} class={pickedExt.has(e.name) ? 'selected' : ''}>
                  <td><input type="checkbox" aria-label="Select project" disabled={!e.importable} checked={pickedExt.has(e.name)} onChange={() => toggleExt(e.name)} /></td>
                  <td class="name-cell">
                    {e.name}
                    <small>{e.services.join(', ') || '-'}{e.configFiles ? ` - ${e.configFiles}` : ''}</small>
                  </td>
                  <td>
                    <Badge color={e.running === e.total ? 'green' : e.running ? 'amber' : 'red'}>
                      {e.running}/{e.total} running
                    </Badge>
                  </td>
                  <td class="actions">
                    <span class="row" style={{ gap: 6, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                      <Link href={`/app/containers?stack=${encodeURIComponent(e.name)}`} class="btn btn-sm btn-plain">
                        View containers
                      </Link>
                      {e.importable ? (
                        <Button size="sm" variant="primary" icon={Import} onClick={() => setImporting(e)}>
                          Import
                        </Button>
                      ) : (
                        <span class="row small muted" style={{ gap: 4 }} title={e.reason}>
                          <Lock size={13} /> Not importable
                        </span>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {moving && (
        <MigrateModal
          stack={moving}
          onClose={() => setMoving(null)}
          onStarted={(s) => {
            setMoving(null);
            navigate(`/app/stacks/${s.id}`);
          }}
        />
      )}
      {importing && (
        <ImportStackModal
          project={importing}
          onClose={() => setImporting(null)}
          onDone={(stack) => {
            setImporting(null);
            stacks.reload(true);
            discovered.reload(true);
            navigate(`/app/stacks/${stack.id}`);
          }}
        />
      )}
    </div>
  );
}
