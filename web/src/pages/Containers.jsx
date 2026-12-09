import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  Container, Play, Square, RotateCw, Trash2, Pause, Zap, ScrollText, Gauge, FileJson, Info, CirclePlus, Box, Hash, Network, Tag, KeyRound, Type,
  HardDrive, RefreshCw, Download, Search, Cpu, MemoryStick, ArrowDownUp, Layers, Rocket, Repeat, X,
} from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, toast } from '../state.js';
import { Link, navigate, query } from '../router.jsx';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, Tabs, Modal, Field, Input, Select, confirmDialog, Spinner } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { containerName, composeProject, stateColor, timeAgo, formatBytes, formatDate, shortId } from '../util.js';

const STATES = ['all', 'running', 'exited', 'paused', 'created'];

function RunModal({ onClose, onDone }) {
  const networks = useApi('/api/docker/networks');
  const volumes = useApi('/api/docker/volumes');
  const [f, setF] = useState({ image: '', name: '', restart: 'unless-stopped', network: '', ports: [], env: [], volumes: [] });
  const [busy, setBusy] = useState(false);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const listEdit = (key, i, patch) => set({ [key]: f[key].map((e, k) => (k === i ? { ...e, ...patch } : e)) });
  const submit = async () => {
    setBusy(true);
    try {
      await api.post('/api/docker/containers/run', f);
      toast.success(`Container started from ${f.image}`);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Run a container"
      icon={Rocket}
      wide
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={Play} loading={busy} disabled={!f.image} onClick={submit}>
            Run container
          </Button>
        </>
      }
    >
      <div class="grid grid-2">
        <Field label="Image" help="Pulled automatically when missing.">
          <Input icon={Box} value={f.image} onInput={(v) => set({ image: v.trim() })} placeholder="nginx:alpine" autoFocus />
        </Field>
        <Field label="Container name (optional)">
          <Input icon={Tag} value={f.name} onInput={(v) => set({ name: v.trim() })} placeholder="my-container" />
        </Field>
        <Field label="Restart policy">
          <Select icon={Repeat} value={f.restart} onChange={(v) => set({ restart: v })} options={['no', 'always', 'unless-stopped', 'on-failure'].map((v) => ({ value: v, label: v }))} />
        </Field>
        <Field label="Network">
          <Select icon={Network} value={f.network} onChange={(v) => set({ network: v })} options={[{ value: '', label: 'Default bridge' }, ...((networks.data || []).filter((n) => !['bridge', 'none'].includes(n.Name)).map((n) => ({ value: n.Name, label: n.Name })))]} />
        </Field>
      </div>
      <div>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="field-label">Port mappings</span>
          <Button size="sm" variant="soft" icon={CirclePlus} onClick={() => set({ ports: [...f.ports, { host: '', container: '', protocol: 'tcp' }] })}>
            Add port
          </Button>
        </div>
        {f.ports.map((p, i) => (
          <div class="row" style={{ marginTop: 6, flexWrap: 'nowrap' }} key={i}>
            <Input size="sm" icon={Hash} value={p.host} onInput={(v) => listEdit('ports', i, { host: v })} placeholder="Host port (optional)" />
            <Input size="sm" icon={Container} value={p.container} onInput={(v) => listEdit('ports', i, { container: v })} placeholder="Container port" />
            <Select size="sm" icon={ArrowDownUp} value={p.protocol} onChange={(v) => listEdit('ports', i, { protocol: v })} options={[{ value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }]} />
            <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" onClick={() => set({ ports: f.ports.filter((_, k) => k !== i) })} />
          </div>
        ))}
      </div>
      <div>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="field-label">Environment variables</span>
          <Button size="sm" variant="soft" icon={CirclePlus} onClick={() => set({ env: [...f.env, { key: '', value: '' }] })}>
            Add variable
          </Button>
        </div>
        {f.env.map((e, i) => (
          <div class="row" style={{ marginTop: 6, flexWrap: 'nowrap' }} key={i}>
            <Input size="sm" icon={KeyRound} value={e.key} onInput={(v) => listEdit('env', i, { key: v })} placeholder="NAME" />
            <Input size="sm" icon={Type} value={e.value} onInput={(v) => listEdit('env', i, { value: v })} placeholder="value" />
            <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" onClick={() => set({ env: f.env.filter((_, k) => k !== i) })} />
          </div>
        ))}
      </div>
      <div>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="field-label">Volumes</span>
          <Button size="sm" variant="soft" icon={CirclePlus} onClick={() => set({ volumes: [...f.volumes, { source: '', target: '' }] })}>
            Add volume
          </Button>
        </div>
        {f.volumes.map((v, i) => (
          <div class="row" style={{ marginTop: 6, flexWrap: 'nowrap' }} key={i}>
            <Select size="sm" icon={HardDrive} value={v.source} onChange={(x) => listEdit('volumes', i, { source: x })} options={((volumes.data && volumes.data.Volumes) || []).map((x) => ({ value: x.Name, label: x.Name }))} placeholder="Named volume" />
            <Input size="sm" icon={Hash} value={v.target} onInput={(x) => listEdit('volumes', i, { target: x })} placeholder="/data" />
            <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" onClick={() => set({ volumes: f.volumes.filter((_, k) => k !== i) })} />
          </div>
        ))}
      </div>
    </Modal>
  );
}

export function Containers() {
  const q = query();
  const list = useApi('/api/docker/containers/json?all=1', { interval: 5000 });
  const [search, setSearch] = useState(q.stack || '');
  const [state, setState] = useState('all');
  const [selected, setSelected] = useState(new Set());
  const [runOpen, setRunOpen] = useState(false);
  const [busy, run] = useAction();
  useRefresh(() => list.reload(true));

  const all = list.data || [];
  const rows = all.filter((c) => {
    if (state !== 'all' && c.State !== state) return false;
    if (!search) return true;
    const s = search.toLowerCase();
    return containerName(c).toLowerCase().includes(s) || c.Image.toLowerCase().includes(s) || composeProject(c).toLowerCase().includes(s);
  });

  const action = async (ids, act) => {
    if (act === 'remove') {
      const ok = await confirmDialog({ title: `Remove ${ids.length} container(s)?`, message: 'Running containers are force-removed. Containers managed by a stack will be recreated on its next deploy.', danger: true, confirmText: 'Remove', confirmIcon: Trash2, checkbox: 'Also remove anonymous volumes' });
      if (!ok) return;
      await run('bulk', async () => {
        for (const id of ids) await api.del(`/api/docker/containers/${id}?force=true${ok.checked ? '&v=true' : ''}`);
      }, `${ids.length} container(s) removed`);
    } else {
      await run('bulk', async () => {
        for (const id of ids) await api.post(`/api/docker/containers/${id}/${act}`);
      }, `${act[0].toUpperCase()}${act.slice(1)} sent to ${ids.length} container(s)`);
    }
    setSelected(new Set());
    list.reload(true);
  };

  const columns = [
    {
      key: 'name',
      label: 'Name',
      sort: (c) => containerName(c),
      render: (c) => (
        <span class="name-cell">
          <Link href={`/app/containers/${c.Id}`}>{containerName(c)}</Link>
          <small class="mono">{shortId(c.Id)}</small>
        </span>
      ),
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
        (c.Ports || []).length ? (
          <span class="row" style={{ gap: 4 }}>
            {c.Ports.filter((p, i, arr) => arr.findIndex((x) => x.PrivatePort === p.PrivatePort && x.PublicPort === p.PublicPort) === i).map((p) => (
              <span class="chip mono" key={`${p.PrivatePort}-${p.PublicPort}`}>
                {p.PublicPort ? `${p.PublicPort}:` : ''}
                {p.PrivatePort}/{p.Type}
              </span>
            ))}
          </span>
        ) : (
          <span class="muted">-</span>
        ),
    },
    {
      key: 'networks',
      label: 'Networks',
      sort: false,
      render: (c) => <span class="small text-2">{Object.keys((c.NetworkSettings && c.NetworkSettings.Networks) || {}).join(', ') || '-'}</span>,
    },
    { key: 'Created', label: 'Created', class: 'num', render: (c) => <span class="small text-2" title={formatDate(c.Created)}>{timeAgo(c.Created)}</span> },
    {
      key: 'actions',
      label: '',
      class: 'actions',
      sort: false,
      render: (c) => (
        <span class="row" style={{ gap: 2, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
          <IconButton size="sm" icon={ScrollText} title="Logs" onClick={() => navigate(`/app/containers/${c.Id}?tab=logs`)} />
          {c.State === 'running' ? (
            <IconButton size="sm" icon={Square} title="Stop" disabled={!!busy} onClick={() => action([c.Id], 'stop')} />
          ) : (
            <IconButton size="sm" variant="success" icon={Play} title="Start" disabled={!!busy} onClick={() => action([c.Id], 'start')} />
          )}
          <IconButton size="sm" icon={RotateCw} title="Restart" disabled={!!busy} onClick={() => action([c.Id], 'restart')} />
          <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" disabled={!!busy} onClick={() => action([c.Id], 'remove')} />
        </span>
      ),
    },
  ];
  const ids = [...selected].filter((id) => all.some((c) => c.Id === id));

  return (
    <div class="page">
      <PageHead
        icon={Container}
        title="Containers"
        actions={
          <Button variant="primary" icon={Rocket} onClick={() => setRunOpen(true)}>
            Run container
          </Button>
        }
      />
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 300 }}>
            <SearchInput value={search} onInput={setSearch} placeholder="Search name, image or stack" />
          </div>
          {STATES.map((s) => (
            <button key={s} type="button" class={`chip ${state === s ? 'primary' : ''}`} onClick={() => setState(s)}>
              {s === 'all' ? `All ${all.length}` : `${s} ${all.filter((c) => c.State === s).length}`}
            </button>
          ))}
          <span class="spacer" />
          {ids.length > 0 && (
            <>
              <span class="small text-2">{ids.length} selected</span>
              <Button size="sm" variant="success" icon={Play} loading={busy === 'bulk'} onClick={() => action(ids, 'start')}>
                Start
              </Button>
              <Button size="sm" icon={Square} onClick={() => action(ids, 'stop')} disabled={!!busy}>
                Stop
              </Button>
              <Button size="sm" icon={RotateCw} onClick={() => action(ids, 'restart')} disabled={!!busy}>
                Restart
              </Button>
              <Button size="sm" variant="danger" icon={Trash2} onClick={() => action(ids, 'remove')} disabled={!!busy}>
                Remove
              </Button>
            </>
          )}
          <IconButton icon={RefreshCw} title="Refresh" onClick={() => list.reload()} />
        </div>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(c) => c.Id}
          selectable
          selected={selected}
          onSelect={setSelected}
          initialSort={{ key: 'name', dir: 1 }}
          empty={<Empty icon={Container} title={list.loading ? 'Loading containers...' : list.error ? list.error.message : 'No containers match'} />}
        />
      </Card>
      {runOpen && (
        <RunModal
          onClose={() => setRunOpen(false)}
          onDone={() => {
            setRunOpen(false);
            list.reload(true);
          }}
        />
      )}
    </div>
  );
}

function LogsTab({ id }) {
  const [tail, setTail] = useState('300');
  const [follow, setFollow] = useState(true);
  const [filter, setFilter] = useState('');
  const logs = useApi(`/api/docker/containers/${id}/logs?tail=${tail}&timestamps=1`, { interval: follow ? 3000 : 0 });
  const ref = useRef(null);
  useEffect(() => {
    if (follow && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs.data, follow]);
  const lines = ((logs.data && logs.data.logs) || '').split('\n').filter((l) => l && (!filter || l.toLowerCase().includes(filter.toLowerCase())));
  const download = () => {
    const blob = new Blob([(logs.data && logs.data.logs) || ''], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${id.slice(0, 12)}-logs.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div class="stack-v">
      <div class="row">
        <div style={{ width: 280 }}>
          <SearchInput value={filter} onInput={setFilter} placeholder="Filter log lines" />
        </div>
        <div style={{ width: 170 }}>
          <Select icon={ScrollText} value={tail} onChange={setTail} options={['100', '300', '1000', '5000'].map((v) => ({ value: v, label: `Last ${v} lines` }))} />
        </div>
        <label class="switch">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.currentTarget.checked)} />
          <span class="track" />
          Auto refresh
        </label>
        <span class="spacer" />
        <Button size="sm" icon={Download} onClick={download}>
          Download
        </Button>
      </div>
      <div class="console" ref={ref} style={{ maxHeight: 520, minHeight: 320 }}>
        {logs.error ? <span class="err">{logs.error.message}</span> : lines.length ? lines.map((l, i) => <div key={i} class={/error|warn|fatal/i.test(l) ? 'err' : ''}>{l}</div>) : <span class="dim">{logs.loading ? 'Loading...' : 'No log output.'}</span>}
      </div>
    </div>
  );
}

function StatsTab({ id, running }) {
  const stats = useApi(running ? `/api/docker/containers/${id}/stats` : null, { interval: 3000 });
  const [history, setHistory] = useState([]);
  useEffect(() => {
    const s = stats.data;
    if (!s || !s.cpu_stats) return;
    const cpuDelta = s.cpu_stats.cpu_usage.total_usage - ((s.precpu_stats.cpu_usage || {}).total_usage || 0);
    const sysDelta = s.cpu_stats.system_cpu_usage - (s.precpu_stats.system_cpu_usage || 0);
    const cpus = s.cpu_stats.online_cpus || 1;
    const cpu = sysDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0;
    const mem = (s.memory_stats.usage || 0) - ((s.memory_stats.stats || {}).inactive_file || 0);
    setHistory((h) => [...h.slice(-29), { cpu, mem, limit: s.memory_stats.limit, net: s.networks }]);
  }, [stats.data]);
  if (!running) return <Empty icon={Gauge} title="Container is not running">Start the container to see live resource usage.</Empty>;
  const last = history[history.length - 1];
  if (!last) return <Empty icon={Gauge} title="Collecting statistics..."><Spinner /></Empty>;
  const rx = Object.values(last.net || {}).reduce((a, n) => a + n.rx_bytes, 0);
  const tx = Object.values(last.net || {}).reduce((a, n) => a + n.tx_bytes, 0);
  const spark = (key, max) => {
    const pts = history.map((h, i) => `${(i / 29) * 100},${30 - Math.min(30, (h[key] / (max || 1)) * 30)}`).join(' ');
    return (
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" style={{ width: '100%', height: 60 }}>
        <polyline points={pts} fill="none" stroke="var(--primary)" stroke-width="1.2" vector-effect="non-scaling-stroke" />
      </svg>
    );
  };
  return (
    <div class="grid grid-3">
      <div class="card card-pad">
        <div class="row text-2 small"><Cpu size={14} /> CPU</div>
        <div class="stat-value" style={{ margin: '6px 0' }}>{last.cpu.toFixed(1)}%</div>
        {spark('cpu', Math.max(100, ...history.map((h) => h.cpu)))}
      </div>
      <div class="card card-pad">
        <div class="row text-2 small"><MemoryStick size={14} /> Memory</div>
        <div class="stat-value" style={{ margin: '6px 0' }}>{formatBytes(last.mem)}</div>
        <div class="meter"><span style={{ width: `${Math.min(100, (last.mem / last.limit) * 100)}%` }} /></div>
        <div class="small muted" style={{ marginTop: 4 }}>of {formatBytes(last.limit)}</div>
        {spark('mem', Math.max(...history.map((h) => h.mem)) * 1.2)}
      </div>
      <div class="card card-pad">
        <div class="row text-2 small"><ArrowDownUp size={14} /> Network I/O</div>
        <div class="stat-value" style={{ margin: '6px 0', fontSize: 18 }}>
          {formatBytes(rx)} <span class="muted small">in</span> / {formatBytes(tx)} <span class="muted small">out</span>
        </div>
      </div>
    </div>
  );
}

export function ContainerDetail({ id }) {
  const q = query();
  const [tab, setTab] = useState(q.tab || 'overview');
  const inspect = useApi(`/api/docker/containers/${id}/json`, { interval: 5000 });
  const [busy, run] = useAction();
  const c = inspect.data;
  const name = c ? c.Name.replace(/^\//, '') : shortId(id);
  const act = (a) =>
    run(a, async () => {
      if (a === 'remove') {
        const ok = await confirmDialog({ title: `Remove ${name}?`, message: 'The container will be force-removed.', danger: true, confirmText: 'Remove', confirmIcon: Trash2 });
        if (!ok) return;
        await api.del(`/api/docker/containers/${id}?force=true`);
        navigate('/app/containers');
        return;
      }
      await api.post(`/api/docker/containers/${id}/${a}`);
      inspect.reload(true);
    }, a === 'remove' ? undefined : `${a} sent to ${name}`);
  if (inspect.error && !c) {
    return (
      <div class="page">
        <Card>
          <Empty icon={Container} title="Container not found">
            {inspect.error.message} <Link href="/app/containers">Back to containers</Link>
          </Empty>
        </Card>
      </div>
    );
  }
  const running = c && c.State.Running;
  const labels = (c && c.Config.Labels) || {};
  const project = labels['com.docker.compose.project'];
  return (
    <div class="page">
      <PageHead
        crumbs={[{ label: 'Containers', href: '/app/containers' }]}
        title={name}
        actions={
          c && (
            <>
              {running ? (
                <Button icon={Square} loading={busy === 'stop'} onClick={() => act('stop')}>Stop</Button>
              ) : (
                <Button variant="success" icon={Play} loading={busy === 'start'} onClick={() => act('start')}>Start</Button>
              )}
              <Button icon={RotateCw} loading={busy === 'restart'} onClick={() => act('restart')}>Restart</Button>
              {running && !c.State.Paused && <Button icon={Pause} loading={busy === 'pause'} onClick={() => act('pause')}>Pause</Button>}
              {c.State.Paused && <Button icon={Play} loading={busy === 'unpause'} onClick={() => act('unpause')}>Resume</Button>}
              {running && <Button icon={Zap} loading={busy === 'kill'} onClick={() => act('kill')}>Kill</Button>}
              <Button variant="danger" icon={Trash2} loading={busy === 'remove'} onClick={() => act('remove')}>Remove</Button>
            </>
          )
        }
      />
      <Card noBody>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'overview', label: 'Overview', icon: Info },
            { value: 'logs', label: 'Logs', icon: ScrollText },
            { value: 'stats', label: 'Stats', icon: Gauge },
            { value: 'inspect', label: 'Inspect', icon: FileJson },
          ]}
        />
        <div class="card-body">
          {!c ? (
            <Empty icon={Container} title="Loading..."><Spinner /></Empty>
          ) : tab === 'overview' ? (
            <div class="grid grid-2">
              <dl class="kv">
                <dt>State</dt>
                <dd><Badge color={stateColor(c.State.Status)}>{c.State.Status}</Badge></dd>
                <dt>ID</dt>
                <dd class="mono small">{c.Id}</dd>
                <dt>Image</dt>
                <dd class="mono small">{c.Config.Image}</dd>
                <dt>Created</dt>
                <dd>{formatDate(c.Created)}</dd>
                <dt>Started</dt>
                <dd>{running ? `${formatDate(c.State.StartedAt)} (${timeAgo(c.State.StartedAt)})` : '-'}</dd>
                <dt>Restart policy</dt>
                <dd>{(c.HostConfig.RestartPolicy || {}).Name || 'no'}</dd>
                <dt>Command</dt>
                <dd class="mono small">{[c.Path, ...(c.Args || [])].join(' ')}</dd>
                {project && (
                  <>
                    <dt>Stack</dt>
                    <dd>
                      <Link href={`/app/stacks`} class="row" style={{ gap: 4 }}>
                        <Layers size={13} />
                        {project} / {labels['com.docker.compose.service']}
                      </Link>
                    </dd>
                  </>
                )}
              </dl>
              <div class="stack-v">
                <div class="section-title"><Network size={15} /> Networks</div>
                <table class="table">
                  <tbody>
                    {Object.entries(c.NetworkSettings.Networks || {}).map(([n, v]) => (
                      <tr key={n}>
                        <td class="name-cell">{n}</td>
                        <td class="mono small">{v.IPAddress || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div class="section-title"><KeyRound size={15} /> Environment</div>
                <div class="console" style={{ minHeight: 0, maxHeight: 200, background: 'var(--surface-2)', color: 'var(--text)' }}>
                  {(c.Config.Env || []).map((e) => <div key={e}>{e.replace(/(PASSWORD|SECRET|TOKEN|KEY)([^=]*)=.*/i, '$1$2=********')}</div>)}
                </div>
                {(c.Mounts || []).length > 0 && (
                  <>
                    <div class="section-title"><HardDrive size={15} /> Mounts</div>
                    {(c.Mounts || []).map((m) => (
                      <div class="small mono" key={m.Destination}>{m.Name || m.Source} : {m.Destination}</div>
                    ))}
                  </>
                )}
              </div>
            </div>
          ) : tab === 'logs' ? (
            <LogsTab id={id} />
          ) : tab === 'stats' ? (
            <StatsTab id={id} running={running} />
          ) : (
            <pre class="console" style={{ maxHeight: 600 }}>{JSON.stringify(c, null, 2)}</pre>
          )}
        </div>
      </Card>
    </div>
  );
}
