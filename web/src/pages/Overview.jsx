import { useEffect, useRef, useState } from 'preact/hooks';
import { Globe2, Layers, Container, RadioTower, Server, Play, Square, RotateCw, Trash2, ScrollText, RefreshCw, Rocket, ArrowRightLeft, TriangleAlert, Globe } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, useApp, setEnv, loadEnvironments, runBulk } from '../state.js';
import { envStatusColor } from '../components/Layout.jsx';
import { Link, navigate } from '../router.jsx';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, Spinner, BulkBar, GitHubIcon, Alert, Select, confirmDialog } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { containerName, composeProject, stateColor, timeAgo, formatDate, shortId } from '../util.js';

const STATES = ['all', 'running', 'exited', 'paused', 'created'];

/**
 * Loads containers from every environment in parallel. Each environment reports
 * its own state, so one slow or offline edge never blocks the others.
 */
function useAllContainers(environments, interval = 10000) {
  const [byEnv, setByEnv] = useState({});
  const ids = environments.map((e) => e.id).join(',');
  const live = useRef(true);
  const load = () => {
    for (const e of environments) {
      setByEnv((s) => ({ ...s, [e.id]: { ...(s[e.id] || {}), loading: true } }));
      api.get(`/api/docker/containers/json?all=1&env=${encodeURIComponent(e.id)}`)
        .then((list) => live.current && setByEnv((s) => ({ ...s, [e.id]: { list, error: null, loading: false, at: Date.now() } })))
        .catch((err) => live.current && setByEnv((s) => ({ ...s, [e.id]: { list: null, error: err.message, loading: false, at: Date.now() } })));
    }
  };
  useEffect(() => {
    live.current = true;
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), interval);
    return () => {
      live.current = false;
      clearInterval(t);
    };
  }, [ids]);
  return { byEnv, reload: load };
}

function Stat({ icon: Icon, label, value, sub, color }) {
  return (
    <div class="card stat">
      <div class="stat-icon" style={color ? { background: `var(--${color}-soft)`, color: `var(--${color})` } : undefined}>
        <Icon size={21} />
      </div>
      <div>
        <div class="stat-value">{value ?? '-'}</div>
        <div class="stat-label">{label}</div>
        {sub && <div class="stat-sub">{sub}</div>}
      </div>
    </div>
  );
}

export function Overview() {
  const app = useApp();
  const environments = app.environments || [];
  const { byEnv, reload } = useAllContainers(environments);
  const stacks = useApi('/api/stacks', { interval: 10000 });
  const [search, setSearch] = useState('');
  const [state, setState] = useState('all');
  const [envFilter, setEnvFilter] = useState('all');
  const [picked, setPicked] = useState(new Set());
  const [pickedStacks, setPickedStacks] = useState(new Set());
  const [busy, run] = useAction();
  useEffect(() => {
    loadEnvironments();
  }, []);
  useRefresh(() => {
    loadEnvironments();
    reload();
    stacks.reload(true);
  });

  const envName = (id) => (environments.find((e) => e.id === id) || { name: id }).name;
  const all = environments.flatMap((e) => ((byEnv[e.id] && byEnv[e.id].list) || []).map((c) => ({ ...c, envId: e.id, key: `${e.id}:${c.Id}` })));
  const stackList = (stacks.data && stacks.data.stacks) || [];
  const reachable = environments.filter((e) => byEnv[e.id] && byEnv[e.id].list);
  const unreachable = environments.filter((e) => byEnv[e.id] && byEnv[e.id].error);
  const running = all.filter((c) => c.State === 'running').length;

  const rows = all.filter((c) => {
    if (envFilter !== 'all' && c.envId !== envFilter) return false;
    if (state !== 'all' && c.State !== state) return false;
    if (!search) return true;
    const s = search.toLowerCase();
    return containerName(c).toLowerCase().includes(s) || c.Image.toLowerCase().includes(s) || composeProject(c).toLowerCase().includes(s) || envName(c.envId).toLowerCase().includes(s);
  });
  const sel = all.filter((c) => picked.has(c.key));

  const open = (envId, path) => {
    if (envId !== app.envId) setEnv(envId);
    navigate(path);
  };

  const containerAction = async (list, act) => {
    let removeVolumes = false;
    if (act === 'remove') {
      const ok = await confirmDialog({ title: `Remove ${list.length} container(s)?`, message: `${list.map((c) => `${containerName(c)} (${envName(c.envId)})`).join(', ')}. Running containers are force-removed; containers managed by a stack are recreated on its next deploy.`, danger: true, confirmText: 'Remove', confirmIcon: Trash2, checkbox: 'Also remove anonymous volumes' });
      if (!ok) return;
      removeVolumes = ok.checked;
    }
    await run(list.length === 1 ? `${act}-${list[0].key}` : 'bulk', async () => {
      await runBulk(
        list,
        (c) => {
          const env = `env=${encodeURIComponent(c.envId)}`;
          return act === 'remove' ? api.del(`/api/docker/containers/${c.Id}?force=true${removeVolumes ? '&v=true' : ''}&${env}`) : api.post(`/api/docker/containers/${c.Id}/${act}?${env}`);
        },
        { done: act === 'remove' ? 'Containers removed' : `${act[0].toUpperCase()}${act.slice(1)} sent`, name: (c) => `${containerName(c)} (${envName(c.envId)})` },
      );
      setPicked((p) => new Set([...p].filter((k) => !list.some((c) => c.key === k))));
      reload();
      stacks.reload(true);
    });
  };

  const stacksSel = stackList.filter((s) => pickedStacks.has(s.id) && !s.busy);
  const stackBulk = (action, done) =>
    run('bulk-stacks', async () => {
      await runBulk(stacksSel, (s) => api.post(`/api/stacks/${s.id}/${action}`), { done, name: (s) => s.name });
      setPickedStacks(new Set());
      stacks.reload(true);
      reload();
    });

  const containerColumns = [
    {
      key: 'name',
      label: 'Name',
      sort: (c) => containerName(c),
      render: (c) => (
        <span class="name-cell">
          <a href={`/app/containers/${c.Id}`} onClick={(ev) => { ev.preventDefault(); open(c.envId, `/app/containers/${c.Id}`); }}>{containerName(c)}</a>
          <small class="mono">{shortId(c.Id)}</small>
        </span>
      ),
    },
    {
      key: 'env',
      label: 'Environment',
      sort: (c) => envName(c.envId),
      render: (c) => {
        const e = environments.find((x) => x.id === c.envId) || {};
        return (
          <span class="chip" style={{ whiteSpace: 'nowrap' }}>
            {e.type === 'local' ? <Server size={12} /> : <RadioTower size={12} />}
            {envName(c.envId)}
          </span>
        );
      },
    },
    { key: 'State', label: 'State', render: (c) => <Badge color={stateColor(c.State)}>{c.State}</Badge> },
    {
      key: 'stack',
      label: 'Stack',
      sort: (c) => composeProject(c),
      render: (c) => (composeProject(c) ? <span class="row small" style={{ gap: 4, flexWrap: 'nowrap' }}><Layers size={13} />{composeProject(c)}</span> : <span class="muted">-</span>),
    },
    { key: 'Image', label: 'Image', render: (c) => <span class="mono small">{c.Image}</span> },
    {
      key: 'ports',
      label: 'Ports',
      sort: false,
      render: (c) =>
        (c.Ports || []).some((p) => p.PublicPort) ? (
          <span class="row" style={{ gap: 4 }}>
            {c.Ports.filter((p, i, arr) => p.PublicPort && arr.findIndex((x) => x.PrivatePort === p.PrivatePort && x.PublicPort === p.PublicPort) === i).map((p) => (
              <span class="chip mono" key={`${p.PrivatePort}-${p.PublicPort}`}>{p.PublicPort}:{p.PrivatePort}</span>
            ))}
          </span>
        ) : (
          <span class="muted">-</span>
        ),
    },
    { key: 'Created', label: 'Created', class: 'num', render: (c) => <span class="small text-2" title={formatDate(c.Created)}>{timeAgo(c.Created)}</span> },
    {
      key: 'actions',
      label: '',
      class: 'actions',
      sort: false,
      render: (c) => (
        <span class="row" style={{ gap: 2, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
          <IconButton size="sm" icon={ScrollText} title="Logs" onClick={() => open(c.envId, `/app/containers/${c.Id}?tab=logs`)} />
          {c.State === 'running' ? (
            <IconButton size="sm" icon={Square} title="Stop" disabled={!!busy} loading={busy === `stop-${c.key}`} onClick={() => containerAction([c], 'stop')} />
          ) : (
            <IconButton size="sm" variant="success" icon={Play} title="Start" disabled={!!busy} loading={busy === `start-${c.key}`} onClick={() => containerAction([c], 'start')} />
          )}
          <IconButton size="sm" icon={RotateCw} title="Restart" disabled={!!busy} loading={busy === `restart-${c.key}`} onClick={() => containerAction([c], 'restart')} />
          <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" disabled={!!busy} onClick={() => containerAction([c], 'remove')} />
        </span>
      ),
    },
  ];

  const stackColumns = [
    {
      key: 'name',
      label: 'Stack',
      render: (s) => (
        <span class="name-cell">
          <a href={`/app/stacks/${s.id}`} onClick={(ev) => { ev.preventDefault(); open(s.envId || 'local', `/app/stacks/${s.id}`); }} class="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            {s.source === 'git' ? <GitHubIcon size={14} /> : <Layers size={14} />}
            {s.name}
          </a>
        </span>
      ),
    },
    { key: 'env', label: 'Environment', sort: (s) => envName(s.envId || 'local'), render: (s) => <span class="chip"><RadioTower size={12} />{envName(s.envId || 'local')}</span> },
    {
      key: 'status',
      label: 'Status',
      sort: (s) => s.status || '',
      render: (s) => {
        const own = all.filter((c) => c.envId === (s.envId || 'local') && composeProject(c) === s.name);
        const r = own.filter((c) => c.State === 'running').length;
        if (s.status === 'error') return <Badge color="red">Error</Badge>;
        if (s.busy || s.status === 'deploying') return <Badge color="blue">{s.busy || 'Deploying'}</Badge>;
        return <Badge color={r && r === own.length ? 'green' : r ? 'amber' : ''}>{byEnv[s.envId || 'local'] && byEnv[s.envId || 'local'].error ? 'Unreachable' : `${r}/${own.length} running`}</Badge>;
      },
    },
    { key: 'url', label: 'Public URL', sort: (s) => s.url || '', render: (s) => (s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" class="row small" style={{ gap: 4 }}><Globe size={13} />{s.url.replace('https://', '')}</a> : <span class="muted small">Not published</span>) },
    { key: 'lastDeployAt', label: 'Last deploy', class: 'num', render: (s) => <span class="small text-2">{s.lastDeployAt ? timeAgo(s.lastDeployAt) : 'never'}</span> },
    {
      key: 'actions',
      label: '',
      class: 'actions',
      sort: false,
      render: (s) => (
        <span class="row" style={{ gap: 2, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
          <IconButton size="sm" variant="primary" icon={Rocket} title="Redeploy" disabled={!!busy || !!s.busy} loading={busy === `dep-${s.id}`} onClick={() => run(`dep-${s.id}`, async () => { await api.post(`/api/stacks/${s.id}/deploy`); stacks.reload(true); }, `Deploying ${s.name}`)} />
          <IconButton size="sm" variant="success" icon={Play} title="Start" disabled={!!busy || !!s.busy} onClick={() => run(`st-${s.id}`, async () => { await api.post(`/api/stacks/${s.id}/start`); reload(); }, `${s.name} started`)} />
          <IconButton size="sm" icon={Square} title="Stop" disabled={!!busy || !!s.busy} onClick={() => run(`sp-${s.id}`, async () => { await api.post(`/api/stacks/${s.id}/stop`); reload(); }, `${s.name} stopped`)} />
        </span>
      ),
    },
  ];

  return (
    <div class="page">
      <PageHead
        icon={Globe2}
        crumbs={[{ label: 'All environments' }]}
        title="Overview"
        actions={<IconButton icon={RefreshCw} title="Refresh" onClick={() => { loadEnvironments(); reload(); stacks.reload(true); }} />}
      />
      {unreachable.length > 0 && (
        <div class="alert alert-warning" role="status">
          <TriangleAlert size={16} />
          <div>
            <b>{unreachable.map((e) => e.name).join(', ')}</b> {unreachable.length === 1 ? 'is' : 'are'} not reachable right now - {unreachable.length === 1 ? 'its' : 'their'} containers are not included below.
          </div>
        </div>
      )}
      <div class="grid grid-4">
        <Stat icon={RadioTower} label="Environments" value={environments.length} sub={`${reachable.length} reachable · ${unreachable.length} offline`} color={unreachable.length ? 'warning' : undefined} />
        <Stat icon={Container} label="Containers" value={all.length} sub={`${running} running · ${all.length - running} stopped`} color="success" />
        <Stat icon={Layers} label="Stacks" value={stackList.length} sub={`${stackList.filter((s) => s.status === 'error').length} with errors · ${stackList.filter((s) => s.url).length} published`} />
        <Stat icon={Globe} label="Published URLs" value={stackList.filter((s) => s.url).length} sub={`on ${new Set(stackList.filter((s) => s.tunnel).map((s) => s.tunnel.tunnelId)).size} tunnel(s)`} color="warning" />
      </div>

      <div class="env-overview">
        {environments.map((e) => {
          const st = byEnv[e.id] || { loading: true };
          const cs = st.list || [];
          const r = cs.filter((c) => c.State === 'running').length;
          const envStacks = stackList.filter((s) => (s.envId || 'local') === e.id);
          const pct = cs.length ? Math.round((r / cs.length) * 100) : 0;
          return (
            <div key={e.id} class={`card env-tile ${e.id === app.envId ? 'current' : ''}`}>
              <div class="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                <span class={`dot ${st.error ? 'red' : st.list ? 'green' : envStatusColor(e)}`} />
                {e.type === 'local' ? <Server size={15} /> : <RadioTower size={15} />}
                <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.name}</b>
                <span class="spacer" />
                {e.id === app.envId && <Badge color="blue" plain>current</Badge>}
              </div>
              <div class="small text-2">
                {st.error ? `Unreachable - ${st.error}` : st.list ? (e.type === 'local' ? 'Local engine' : `Edge${e.status && e.status.hostname ? ` · ${e.status.hostname}` : ''}`) : <span class="row" style={{ gap: 6 }}><Spinner size={12} /> Loading...</span>}
              </div>
              <div class="env-tile-nums">
                <span><b>{st.list ? r : '-'}</b><small>running</small></span>
                <span><b>{st.list ? cs.length - r : '-'}</b><small>stopped</small></span>
                <span><b>{envStacks.length}</b><small>stacks</small></span>
              </div>
              <div class="meter" title={`${pct}% running`}><span style={{ width: `${pct}%` }} /></div>
              <div class="row" style={{ gap: 6 }}>
                <Button size="sm" variant="soft" icon={ArrowRightLeft} onClick={() => open(e.id, '/app')}>Open</Button>
                <Button size="sm" variant="plain" disabled={!st.list} onClick={() => setEnvFilter(envFilter === e.id ? 'all' : e.id)}>{envFilter === e.id ? 'Show all' : 'Only this'}</Button>
              </div>
            </div>
          );
        })}
      </div>

      <Card title="All containers" icon={Container} hint={`${rows.length} of ${all.length} across ${reachable.length} environment(s)`} noBody>
        <div class="toolbar">
          <div style={{ width: 280 }}>
            <SearchInput value={search} onInput={setSearch} placeholder="Search name, image, stack or environment" />
          </div>
          <div style={{ width: 190 }}>
            <Select size="sm" icon={RadioTower} value={envFilter} onChange={setEnvFilter} options={[{ value: 'all', label: 'All environments' }, ...environments.map((e) => ({ value: e.id, label: e.name }))]} />
          </div>
          {STATES.map((s) => (
            <button key={s} type="button" class={`chip ${state === s ? 'primary' : ''}`} onClick={() => setState(s)}>
              {s === 'all' ? `All ${all.length}` : `${s} ${all.filter((c) => c.State === s).length}`}
            </button>
          ))}
          <span class="spacer" />
          <BulkBar count={sel.length} onClear={() => setPicked(new Set())}>
            <Button size="sm" variant="success" icon={Play} loading={busy === 'bulk'} onClick={() => containerAction(sel, 'start')}>Start</Button>
            <Button size="sm" icon={Square} disabled={!!busy} onClick={() => containerAction(sel, 'stop')}>Stop</Button>
            <Button size="sm" icon={RotateCw} disabled={!!busy} onClick={() => containerAction(sel, 'restart')}>Restart</Button>
            <Button size="sm" variant="danger" icon={Trash2} disabled={!!busy} onClick={() => containerAction(sel, 'remove')}>Remove</Button>
          </BulkBar>
        </div>
        <DataTable
          columns={containerColumns}
          rows={rows}
          rowKey={(c) => c.key}
          selectable
          selected={picked}
          onSelect={setPicked}
          initialSort={{ key: 'env', dir: 1 }}
          empty={<Empty icon={Container} title={Object.values(byEnv).some((x) => x.loading) && !all.length ? 'Loading containers...' : 'No containers match'} />}
        />
      </Card>

      <Card title="All stacks" icon={Layers} hint={`${stackList.length} across all environments`} noBody>
        <div class="toolbar">
          <span class="small text-2">Select stacks to act on them together, whichever environment they run in.</span>
          <span class="spacer" />
          <BulkBar count={stacksSel.length} onClear={() => setPickedStacks(new Set())}>
            <Button size="sm" variant="primary" icon={Rocket} loading={busy === 'bulk-stacks'} onClick={() => stackBulk('deploy', 'Deployments started')}>Redeploy</Button>
            <Button size="sm" variant="success" icon={Play} disabled={!!busy} onClick={() => stackBulk('start', 'Stacks started')}>Start</Button>
            <Button size="sm" icon={Square} disabled={!!busy} onClick={() => stackBulk('stop', 'Stacks stopped')}>Stop</Button>
          </BulkBar>
          <Link href="/app/stacks" class="btn btn-sm btn-plain">Manage stacks</Link>
        </div>
        <DataTable
          columns={stackColumns}
          rows={stackList}
          rowKey={(s) => s.id}
          selectable
          selected={pickedStacks}
          onSelect={setPickedStacks}
          canSelect={(s) => !s.busy}
          initialSort={{ key: 'name', dir: 1 }}
          empty={<Empty icon={Layers} title={stacks.loading ? 'Loading stacks...' : 'No stacks yet'}><Link href="/app/stacks/new">Deploy your first stack</Link></Empty>}
        />
      </Card>
    </div>
  );
}
