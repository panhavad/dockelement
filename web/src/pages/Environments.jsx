import { useEffect, useState } from 'preact/hooks';
import {
  RadioTower, Server, CirclePlus, RefreshCw, Terminal, Pencil, KeyRound, Trash2, Cloud, Globe, Link2, Tag, Copy, ArrowRightLeft, ShieldCheck, TriangleAlert,
  CircleCheck, Cpu, MemoryStick, Container, Layers, Clock, Lock, Waypoints, Plug,
} from 'lucide-preact';
import { api } from '../api.js';
import { useApp, useApi, useAction, toast, setEnv, loadEnvironments } from '../state.js';
import { Link, navigate } from '../router.jsx';
import { Card, Badge, Button, IconButton, Empty, Modal, Field, Input, PasswordInput, Select, Segmented, Alert, Spinner, confirmDialog } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { envStatusColor } from '../components/Layout.jsx';
import { AssignTunnelModal } from '../components/Migrate.jsx';
import { timeAgo, formatBytes, copyText } from '../util.js';

function statusBadge(e) {
  if (e.type === 'local') return e.status && e.status.online ? <Badge color="green">Engine online</Badge> : <Badge color="red">Engine offline</Badge>;
  if (!e.status || !e.status.lastCheck) return <Badge>Waiting for agent</Badge>;
  if (!e.status.online) return <Badge color="red" title={e.status.error}>Offline</Badge>;
  if (e.status.dockerReachable === false) return <Badge color="amber">Docker unreachable</Badge>;
  return <Badge color="green">Online</Badge>;
}

function CodeLine({ text, label }) {
  return (
    <div class="code-line">
      <pre>{text}</pre>
      <IconButton size="sm" icon={Copy} title={`Copy ${label || ''}`} onClick={() => copyText(text).then(() => toast.success('Copied to clipboard'))} />
    </div>
  );
}

export function SetupModal({ env, setup, onClose }) {
  const [status, setStatus] = useState(env.status || {});
  useEffect(() => {
    let stop = false;
    let t;
    const poll = async () => {
      try {
        const r = await api.post(`/api/environments/${env.id}/test`);
        if (stop) return;
        setStatus(r.environment.status);
        if (r.environment.status.online) {
          clearInterval(t);
          loadEnvironments();
        }
      } catch { /* keep polling */ }
    };
    poll();
    t = setInterval(poll, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [env.id]);
  return (
    <Modal title={`Connect ${env.name}`} icon={Terminal} wide onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      {status.online ? (
        <Alert type="success" icon={CircleCheck}>
          <b>Connected.</b> The edge agent on <b>{status.hostname}</b> is online{status.dockerVersion ? ` with Docker ${status.dockerVersion}` : ''}. Pick it from the environment switcher to manage it.
        </Alert>
      ) : (
        <Alert icon={RadioTower}>
          <span>
            <Spinner size={13} /> Waiting for the edge agent at <b>{env.url}</b>. Run the steps below on the remote machine; this window updates automatically.
          </span>
          {status.error && <div class="small muted" style={{ marginTop: 4 }}>Last check: {status.error}</div>}
        </Alert>
      )}
      <ol class="steps">
        <li>
          <div class="stack-v" style={{ gap: 6 }}>
            <b>Get DockElement on the edge machine</b>
            <span class="small text-2">The edge agent is built locally from the same source (no application image is pulled).</span>
            <CodeLine text={setup.commands[0]} label="command" />
          </div>
        </li>
        <li>
          <div class="stack-v" style={{ gap: 6 }}>
            <b>Create a <code>.env</code> file next to <code>docker-compose.edge.yml</code></b>
            <span class="small text-2">Keep it secret - the key lets DockElement control Docker on that machine.</span>
            <CodeLine text={setup.envFile.trim()} label=".env" />
          </div>
        </li>
        <li>
          <div class="stack-v" style={{ gap: 6 }}>
            <b>Start the agent{setup.tunnelToken ? ' and its Cloudflare tunnel' : ''}</b>
            <CodeLine text={`${setup.commands[1]}\n${setup.commands[2]}`} label="commands" />
          </div>
        </li>
        {!setup.tunnelToken && (
          <li>
            <div class="stack-v" style={{ gap: 6 }}>
              <b>Publish the agent</b>
              <span class="small text-2">
                Route <code>{env.url}</code> to <code>{setup.publishTarget}</code> with a Cloudflare Tunnel on that machine (recommended), or any reverse proxy with HTTPS. The agent only answers requests signed with the key.
              </span>
            </div>
          </li>
        )}
      </ol>
    </Modal>
  );
}

function AddModal({ onClose, onCreated }) {
  const conns = useApi('/api/cloudflare/accounts');
  const list = (conns.data && conns.data.connections) || [];
  const [f, setF] = useState({ name: '', mode: 'cloudflare', url: 'https://', connectionId: '', accountId: '', zoneId: '', zoneName: '', subdomain: '', accessId: '', accessSecret: '', key: '' });
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (p) => setF((x) => ({ ...x, ...p }));
  useEffect(() => {
    if (conns.data && !list.length && f.mode === 'cloudflare') set({ mode: 'url' });
    if (list.length && !f.connectionId) set({ connectionId: list[0].id, accountId: list[0].accounts[0] && list[0].accounts[0].id });
  }, [conns.data]);
  const conn = list.find((c) => c.id === f.connectionId);
  const zones = useApi(f.mode === 'cloudflare' && f.connectionId && f.accountId ? `/api/cloudflare/accounts/${f.connectionId}/zones?accountId=${f.accountId}` : null);
  const hostname = f.zoneName ? `${f.subdomain ? `${f.subdomain}.` : ''}${f.zoneName}` : '';
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const body = { name: f.name, mode: f.mode };
      if (f.mode === 'cloudflare') body.cloudflare = { connectionId: f.connectionId, accountId: f.accountId, zoneId: f.zoneId, zoneName: f.zoneName, subdomain: f.subdomain };
      else body.url = f.url;
      if (f.accessId) body.access = { clientId: f.accessId, clientSecret: f.accessSecret };
      if (f.key) body.key = f.key;
      const r = await api.post('/api/environments', body);
      onCreated(r.environment, r.setup);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const valid = f.name.trim() && (f.mode === 'cloudflare' ? f.connectionId && f.zoneId && f.subdomain : /^https?:\/\/.+/.test(f.url));
  return (
    <Modal
      title="Add edge environment"
      icon={RadioTower}
      wide
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={CirclePlus} loading={busy} disabled={!valid} onClick={submit}>Create environment</Button>
        </>
      }
    >
      {error && <Alert type="danger">{error}</Alert>}
      <div class="text-2 small">
        An edge environment is another machine running the small <b>DockElement edge agent</b>. This DockElement connects to the agent's URL and manages that machine's Docker: containers, images, networks, volumes and stacks.
      </div>
      <Field label="Name">
        <Input icon={Tag} value={f.name} onInput={(v) => set({ name: v })} placeholder="Office NAS" autoFocus />
      </Field>
      <Field as="div" label="How will DockElement reach the agent?">
        <Segmented
          value={f.mode}
          onChange={(v) => set({ mode: v })}
          options={[
            { value: 'cloudflare', label: 'Create a Cloudflare Tunnel (recommended)', icon: Cloud, disabled: !list.length },
            { value: 'url', label: 'I will publish it myself', icon: Link2 },
          ]}
        />
      </Field>
      {f.mode === 'cloudflare' ? (
        <>
          <div class="grid grid-2">
            <Field label="Cloudflare connection">
              <Select icon={Cloud} value={f.connectionId} onChange={(v) => {
                const c = list.find((x) => x.id === v);
                set({ connectionId: v, accountId: c && c.accounts[0] ? c.accounts[0].id : '', zoneId: '', zoneName: '' });
              }} options={list.map((c) => ({ value: c.id, label: c.label }))} />
            </Field>
            <Field label="Cloudflare account">
              <Select icon={Cloud} value={f.accountId} onChange={(v) => set({ accountId: v, zoneId: '', zoneName: '' })} options={((conn && conn.accounts) || []).map((a) => ({ value: a.id, label: a.name }))} />
            </Field>
            <Field label="Subdomain for the agent">
              <Input icon={Globe} value={f.subdomain} onInput={(v) => set({ subdomain: v.toLowerCase().replace(/[^a-z0-9.-]/g, '') })} placeholder="nas-edge" suffix={f.zoneName ? `.${f.zoneName}` : undefined} />
            </Field>
            <Field label="Domain">
              <Select icon={Globe} value={f.zoneId} onChange={(v) => {
                const z = zones.data && zones.data.zones.find((x) => x.id === v);
                set({ zoneId: v, zoneName: z ? z.name : '' });
              }} options={((zones.data && zones.data.zones) || []).map((z) => ({ value: z.id, label: z.name }))} placeholder={zones.loading ? 'Loading...' : 'Select a domain'} />
            </Field>
          </div>
          <Alert icon={Waypoints}>
            DockElement creates a tunnel <b>dockelement-edge-...</b>, routes <code>https://{hostname || '...'}</code> to the agent and creates the DNS record. You get a tunnel token to run next to the agent.
          </Alert>
        </>
      ) : (
        <Field label="Agent URL" help="The public URL where the agent is published, e.g. through your own Cloudflare Tunnel. HTTPS is strongly recommended.">
          <Input icon={Link2} value={f.url} onInput={(v) => set({ url: v.trim() })} placeholder="https://edge1.example.com" invalid={f.url.startsWith('http://') && f.url.length > 8} />
          {f.url.startsWith('http://') && f.url.length > 8 && <span class="field-error">Plain HTTP exposes Docker data in transit. Requests stay signed, but use HTTPS outside a trusted network.</span>}
        </Field>
      )}
      <a href="#" class="small" onClick={(e) => { e.preventDefault(); setAdvanced(!advanced); }}>{advanced ? 'Hide' : 'Show'} advanced options</a>
      {advanced && (
        <div class="grid grid-2">
          <Field label="Cloudflare Access client ID (optional)" help="If the agent hostname is protected by Cloudflare Access, use a service token.">
            <Input icon={ShieldCheck} value={f.accessId} onInput={(v) => set({ accessId: v.trim() })} placeholder="xxxx.access" />
          </Field>
          <Field label="Cloudflare Access client secret">
            <PasswordInput icon={Lock} value={f.accessSecret} onInput={(v) => set({ accessSecret: v.trim() })} />
          </Field>
          <Field label="Existing edge key (optional)" help="Only when re-adding an agent that already runs with a key. Otherwise a new key is generated." style={{ gridColumn: 'span 2' }}>
            <PasswordInput icon={KeyRound} value={f.key} onInput={(v) => set({ key: v.trim() })} placeholder="Leave empty to generate a new key" />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function EditModal({ env, onClose, onDone }) {
  const [f, setF] = useState({ name: env.name, url: env.url, accessId: '', accessSecret: '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name, url: f.url };
      if (f.accessId) body.access = { clientId: f.accessId, clientSecret: f.accessSecret };
      await api.patch(`/api/environments/${env.id}`, body);
      toast.success('Environment updated');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Edit ${env.name}`} icon={Pencil} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={CircleCheck} loading={busy} onClick={save}>Save</Button></>}>
      <Field label="Name">
        <Input icon={Tag} value={f.name} onInput={(v) => setF({ ...f, name: v })} />
      </Field>
      <Field label="Agent URL">
        <Input icon={Link2} value={f.url} onInput={(v) => setF({ ...f, url: v.trim() })} disabled={!!env.tunnel} />
      </Field>
      <Field label={`Cloudflare Access client ID ${env.access ? '(set - enter to replace)' : '(optional)'}`}>
        <Input icon={ShieldCheck} value={f.accessId} onInput={(v) => setF({ ...f, accessId: v.trim() })} />
      </Field>
      <Field label="Cloudflare Access client secret">
        <PasswordInput icon={Lock} value={f.accessSecret} onInput={(v) => setF({ ...f, accessSecret: v.trim() })} />
      </Field>
    </Modal>
  );
}

export function Environments() {
  const { user, envId } = useApp();
  const isAdmin = user && user.role === 'admin';
  const envs = useApi('/api/environments', { interval: 15000 });
  const [modal, setModal] = useState(null);
  const [busy, run] = useAction();
  useRefresh(() => envs.reload(true));
  const list = (envs.data && envs.data.environments) || [];
  const reload = () => {
    envs.reload(true);
    loadEnvironments();
  };

  const test = (e) => run(`t-${e.id}`, async () => {
    const r = await api.post(`/api/environments/${e.id}/test`);
    reload();
    toast(r.environment.status.online ? `${e.name} is online` : `${e.name} is offline: ${r.environment.status.error}`, r.environment.status.online ? 'success' : 'error');
  });
  const showSetup = (e) => run(`s-${e.id}`, async () => {
    const r = await api.get(`/api/environments/${e.id}/setup`);
    setModal({ type: 'setup', env: e, setup: r.setup });
  });
  const rotate = async (e) => {
    if (!(await confirmDialog({ title: `Rotate the key of ${e.name}?`, message: 'The current key stops working immediately. You must update EDGE_KEY on the edge host and restart the agent.', danger: true, confirmText: 'Rotate key', confirmIcon: KeyRound }))) return;
    run(`r-${e.id}`, async () => {
      const r = await api.post(`/api/environments/${e.id}/rotate-key`);
      reload();
      setModal({ type: 'setup', env: r.environment, setup: r.setup });
    });
  };
  const remove = async (e) => {
    const ok = await confirmDialog({ title: `Remove ${e.name}?`, message: 'DockElement stops managing this machine. Containers on it keep running. Remove its stacks first.', danger: true, confirmText: 'Remove environment', confirmIcon: Trash2, checkbox: e.tunnel ? `Also delete the Cloudflare tunnel ${e.tunnel.tunnelName}` : undefined });
    if (!ok) return;
    run(`d-${e.id}`, async () => {
      const r = await api.del(`/api/environments/${e.id}${ok.checked ? '?deleteTunnel=1' : ''}`);
      if (r.warning) toast.error(r.warning);
      if (envId === e.id) setEnv('local');
      reload();
    }, 'Environment removed');
  };

  return (
    <div class="page">
      <PageHead icon={RadioTower} title="Environments" actions={isAdmin && <Button variant="primary" icon={CirclePlus} onClick={() => setModal({ type: 'add' })}>Add edge environment</Button>} />
      <Alert icon={RadioTower}>
        Manage several Docker hosts from this one DockElement. Each remote machine runs the lightweight <b>DockElement edge agent</b>, published at its own URL (ideally through Cloudflare Tunnel). Requests to the agent are signed with a per-environment key.
      </Alert>
      {envs.loading && !envs.data ? (
        <Card><Empty icon={RadioTower} title="Loading environments..."><Spinner /></Empty></Card>
      ) : (
        <div class="grid grid-3">
          {list.map((e) => {
            const s = e.status || {};
            const current = e.id === envId;
            return (
              <div key={e.id} class={`card env-card ${current ? 'current' : ''}`}>
                <div class="env-head">
                  <span class="env-icon">
                    {e.type === 'local' ? <Server size={20} /> : <RadioTower size={20} />}
                    <span class={`dot ${envStatusColor(e)}`} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div class="row" style={{ gap: 6 }}>
                      <b class="truncate" style={{ fontSize: 15 }}>{e.name}</b>
                      {current && <Badge color="blue" plain>current</Badge>}
                    </div>
                    <div class="row small" style={{ gap: 6 }}>
                      <Badge plain>{e.type === 'local' ? 'Local' : 'Edge agent'}</Badge>
                      {statusBadge(e)}
                    </div>
                  </div>
                </div>
                <dl class="env-meta">
                  <dt>{e.type === 'local' ? 'Engine' : 'URL'}</dt>
                  <dd class="mono" title={e.url}>{e.url}</dd>
                  {e.type === 'edge' && (
                    <>
                      <dt>Host</dt>
                      <dd>{s.hostname || '-'}</dd>
                      <dt>Docker</dt>
                      <dd>{s.dockerVersion ? `${s.dockerVersion} · ${s.running ?? '-'}/${s.containers ?? '-'} running` : '-'}</dd>
                      <dt>Resources</dt>
                      <dd>{s.ncpu ? `${s.ncpu} CPU · ${formatBytes(s.memTotal)}` : '-'}</dd>
                      <dt>Last seen</dt>
                      <dd>{s.lastSeen ? timeAgo(s.lastSeen) : 'never'}</dd>
                      {e.tunnel && (
                        <>
                          <dt>Agent tunnel</dt>
                          <dd>{e.tunnel.tunnelName}</dd>
                        </>
                      )}
                    </>
                  )}
                  <dt>Stack tunnel</dt>
                  <dd class="row" style={{ gap: 4, flexWrap: 'nowrap' }} title="Stacks on this environment publish through this Cloudflare tunnel; moved stacks switch to it">
                    {e.assignedTunnel ? <span class="row" style={{ gap: 4 }}><Waypoints size={13} /> {e.assignedTunnel.tunnelName}</span> : <span class="muted">Not assigned</span>}
                    {isAdmin && <IconButton size="sm" icon={Pencil} title={`Assign the stack tunnel of ${e.name}`} onClick={() => setModal({ type: 'tunnel', env: e })} />}
                  </dd>
                  <dt>Stacks</dt>
                  <dd>{e.stacks}</dd>
                </dl>
                {e.type === 'edge' && !e.secure && <span class="small row" style={{ gap: 4, color: 'var(--warning)' }}><TriangleAlert size={13} /> Plain HTTP connection</span>}
                {e.type === 'edge' && s.error && !s.online && <span class="small" style={{ color: 'var(--danger)' }}>{s.error}</span>}
                <div class="row" style={{ marginTop: 'auto', justifyContent: 'space-between' }}>
                  {current ? (
                    <Button size="sm" variant="soft" icon={Container} onClick={() => navigate('/app/containers')}>Open</Button>
                  ) : (
                    <Button size="sm" variant="soft" icon={ArrowRightLeft} onClick={() => { setEnv(e.id); toast(`Switched to ${e.name}`, 'info', 2500); navigate('/app'); }}>Switch to</Button>
                  )}
                  {e.type === 'edge' ? (
                    <span class="row" style={{ gap: 2 }}>
                      <IconButton size="sm" icon={RefreshCw} title="Test connection" loading={busy === `t-${e.id}`} onClick={() => test(e)} />
                      {isAdmin && (
                        <>
                          <IconButton size="sm" icon={Terminal} title="Setup instructions" loading={busy === `s-${e.id}`} onClick={() => showSetup(e)} />
                          <IconButton size="sm" icon={Pencil} title="Edit" onClick={() => setModal({ type: 'edit', env: e })} />
                          <IconButton size="sm" icon={KeyRound} title="Rotate key" loading={busy === `r-${e.id}`} onClick={() => rotate(e)} />
                          <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" loading={busy === `d-${e.id}`} onClick={() => remove(e)} />
                        </>
                      )}
                    </span>
                  ) : (
                    isAdmin && <Link href="/app/admin/settings" class="btn btn-sm btn-plain"><Pencil size={13} /> Rename</Link>
                  )}
                </div>
              </div>
            );
          })}
          {isAdmin && (
            <button type="button" class="card env-card" style={{ alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', cursor: 'pointer', minHeight: 220, background: 'transparent' }} onClick={() => setModal({ type: 'add' })}>
              <span class="empty-icon" style={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--surface-3)', color: 'var(--primary)' }}><Plug size={20} /></span>
              <b>Connect another machine</b>
              <span class="small text-2">Run the edge agent and manage it from here</span>
            </button>
          )}
        </div>
      )}
      <Card title="How edge environments work" icon={Layers}>
        <div class="text-2 small" style={{ lineHeight: 1.7 }}>
          The edge agent runs next to Docker on the remote machine and exposes a small signed API on port 80 inside its container. You publish it at a URL - DockElement can create the Cloudflare Tunnel, hostname and DNS record for you. Every request carries an HMAC signature with a timestamp, so it cannot be forged or replayed, and Git tokens and stack variables are encrypted end-to-end inside job payloads. Stacks are cloned and deployed by the agent on that machine; tunnel publishing works the same as locally when a cloudflared connector runs on that host.
        </div>
      </Card>
      {modal && modal.type === 'add' && <AddModal onClose={() => setModal(null)} onCreated={(env, setup) => { reload(); setModal({ type: 'setup', env, setup }); }} />}
      {modal && modal.type === 'setup' && <SetupModal env={modal.env} setup={modal.setup} onClose={() => { setModal(null); reload(); }} />}
      {modal && modal.type === 'edit' && <EditModal env={modal.env} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal && modal.type === 'tunnel' && <AssignTunnelModal env={modal.env} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </div>
  );
}
