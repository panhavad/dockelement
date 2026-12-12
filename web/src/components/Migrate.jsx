import { useEffect, useState } from 'preact/hooks';
import { Cloud, Waypoints, ArrowRightLeft, ArrowRight, Database, FolderOpen, HardDrive, ShieldCheck, TriangleAlert, CircleX, RadioTower, Server, Globe, Unlink, CircleCheck } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useApp, useAction, toast, loadEnvironments } from '../state.js';
import { Link } from '../router.jsx';
import { Modal, Field, Select, Alert, Badge, Button, Spinner } from './ui.jsx';

/** Cloudflare connection / account / tunnel selector. value: { connectionId, accountId, tunnelId, tunnelName } */
export function TunnelPicker({ value, onChange }) {
  const conns = useApi('/api/cloudflare/accounts');
  const list = (conns.data && conns.data.connections) || [];
  const v = value || {};
  useEffect(() => {
    if (list.length && !v.connectionId) onChange({ connectionId: list[0].id, accountId: list[0].accounts[0] && list[0].accounts[0].id, tunnelId: '', tunnelName: '' });
  }, [conns.data]);
  const conn = list.find((c) => c.id === v.connectionId);
  const tunnels = useApi(v.connectionId && v.accountId ? `/api/cloudflare/accounts/${v.connectionId}/tunnels?accountId=${v.accountId}` : null);
  const tlist = (tunnels.data && tunnels.data.tunnels) || [];
  if (conns.data && !list.length) {
    return (
      <Alert>
        No Cloudflare connection yet. <Link href="/app/tunnels">Connect Cloudflare</Link> first.
      </Alert>
    );
  }
  return (
    <div class="grid grid-3">
      <Field label="Cloudflare connection">
        <Select icon={Cloud} value={v.connectionId} onChange={(id) => {
          const c = list.find((x) => x.id === id);
          onChange({ connectionId: id, accountId: c && c.accounts[0] ? c.accounts[0].id : '', tunnelId: '', tunnelName: '' });
        }} options={list.map((c) => ({ value: c.id, label: c.label }))} />
      </Field>
      <Field label="Cloudflare account">
        <Select icon={Cloud} value={v.accountId} onChange={(id) => onChange({ ...v, accountId: id, tunnelId: '', tunnelName: '' })} options={((conn && conn.accounts) || []).map((a) => ({ value: a.id, label: a.name }))} />
      </Field>
      <Field label="Tunnel" help={tunnels.error ? tunnels.error.message : tunnels.loading ? 'Loading tunnels...' : ''}>
        <Select icon={Waypoints} value={v.tunnelId} placeholder="Select a tunnel" onChange={(id) => {
          const t = tlist.find((x) => x.id === id);
          onChange({ ...v, tunnelId: id, tunnelName: t ? t.name : '' });
        }} options={tlist.map((x) => ({ value: x.id, label: `${x.name} (${x.status})` }))} />
      </Field>
    </div>
  );
}

/** Admin dialog: which tunnel serves the stacks of an environment. */
export function AssignTunnelModal({ env, onClose, onDone }) {
  const [value, setValue] = useState(env.assignedTunnel ? { ...env.assignedTunnel } : null);
  const [busy, run] = useAction();
  const save = (clear) =>
    run(clear ? 'clear' : 'save', async () => {
      await api.put(`/api/environments/${env.id}/tunnel`, clear ? {} : value);
      await loadEnvironments();
      onDone();
    }, clear ? `Tunnel unassigned from ${env.name}` : `Tunnel assigned to ${env.name}`);
  return (
    <Modal
      title={`Stack tunnel for ${env.name}`}
      icon={Waypoints}
      wide
      onClose={onClose}
      footer={
        <>
          {env.assignedTunnel && <Button variant="danger" icon={Unlink} loading={busy === 'clear'} onClick={() => save(true)} style={{ marginRight: 'auto' }}>Unassign</Button>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={CircleCheck} loading={busy === 'save'} disabled={!value || !value.tunnelId} onClick={() => save(false)}>Assign tunnel</Button>
        </>
      }
    >
      <Alert icon={Waypoints}>
        Pick the tunnel whose <b>cloudflared connector runs on {env.name}</b>. New stacks on this environment publish through it by default, and stacks moved here are switched to it automatically.
      </Alert>
      <TunnelPicker value={value} onChange={setValue} />
    </Modal>
  );
}

const KIND = {
  volume: { icon: Database, label: 'Volume' },
  anonymous: { icon: HardDrive, label: 'Anonymous volume' },
  bind: { icon: FolderOpen, label: 'Bind mount' },
};

/** Moves a stack (data, configuration, tunnel route) to another environment. */
export function MigrateModal({ stack, onClose, onStarted }) {
  const app = useApp();
  const isAdmin = app.user && app.user.role === 'admin';
  const fromId = stack.envId || 'local';
  const targets = app.environments.filter((e) => e.id !== fromId);
  const [target, setTarget] = useState(targets.length === 1 ? targets[0].id : '');
  const [tunnel, setTunnel] = useState(null);
  const [remember, setRemember] = useState(true);
  const [removeSource, setRemoveSource] = useState(false);
  const [replaceStale, setReplaceStale] = useState(false);
  const [busy, run] = useAction();
  const plan = useApi(target ? `/api/stacks/${stack.id}/migrate?target=${encodeURIComponent(target)}${replaceStale ? '&replace=1' : ''}` : null);
  const p = plan.data && plan.data.plan;
  const needsTunnel = !!(p && p.tunnel && p.tunnel.needsChoice);
  const ready = p && !plan.loading && !p.blockers.length && (!needsTunnel || (tunnel && tunnel.tunnelId));
  const copies = p ? p.data.filter((d) => d.action === 'copy').length : 0;
  const envName = (id) => (app.environments.find((e) => e.id === id) || {}).name || id;

  const start = () =>
    run('start', async () => {
      const r = await api.post(`/api/stacks/${stack.id}/migrate`, { target, tunnel: needsTunnel ? tunnel : undefined, rememberTunnel: needsTunnel && isAdmin && remember, removeSource, replaceStale });
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
      onStarted(r.stack);
    }, `Moving ${stack.name} to ${envName(target)}`);

  return (
    <Modal
      title={`Move ${stack.name} to another environment`}
      icon={ArrowRightLeft}
      wide
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={ArrowRightLeft} loading={busy === 'start'} disabled={!ready} onClick={start}>
            Move stack
          </Button>
        </>
      }
    >
      <div class="migrate-route">
        <div class="migrate-env">
          {fromId === 'local' ? <Server size={18} /> : <RadioTower size={18} />}
          <div>
            <small>From</small>
            <b>{envName(fromId)}</b>
          </div>
        </div>
        <ArrowRight size={20} class="muted" />
        <div class="migrate-env grow">
          <Field label="To">
            <Select
              icon={RadioTower}
              value={target}
              placeholder={targets.length ? 'Choose an environment' : 'No other environment'}
              onChange={(v) => {
                setTarget(v);
                setTunnel(null);
              }}
              options={targets.map((e) => ({ value: e.id, label: `${e.name}${e.type === 'local' ? ' (local)' : ''}${e.status && e.status.online === false ? ' - offline' : ''}` }))}
            />
          </Field>
        </div>
      </div>

      {!target && <div class="small text-2">Choose where the stack should run. DockElement checks both hosts before anything changes.</div>}
      {target && plan.loading && !p && (
        <div class="row text-2" style={{ gap: 8 }}>
          <Spinner /> Checking both environments...
        </div>
      )}
      {plan.error && <Alert type="danger">{plan.error.message}</Alert>}
      {p && (
        <>
          {p.blockers.map((b) => (
            <Alert key={b} type="danger" icon={CircleX}>{b}</Alert>
          ))}
          {p.stale && (p.stale.length > 0 || p.staleFolder) && (
            <label class="check-line" style={{ color: 'var(--danger)' }}>
              <input type="checkbox" checked={replaceStale} onChange={(e) => setReplaceStale(e.currentTarget.checked)} />
              Delete the existing copy on {p.target.name} first ({[...p.stale, ...(p.staleFolder ? ['stack folder'] : [])].join(', ')}, e.g. the backup kept by an earlier move) and replace it with the current data
            </label>
          )}
          {p.warnings.map((w) => (
            <Alert key={w} type="warning" icon={TriangleAlert}>{w}</Alert>
          ))}

          <ol class="steps migrate-steps">
            <li><span><b>Stop</b> {stack.name} on {p.source.name} so the data cannot change</span></li>
            <li><span><b>Create</b> containers, networks and volumes on {p.target.name} without starting them</span></li>
            <li><span><b>Copy</b> {copies} data location{copies === 1 ? '' : 's'} and <b>verify every file</b> (size, owner, permissions, SHA-256)</span></li>
            <li><span><b>Start</b> the stack on {p.target.name}{p.tunnel ? <> and switch <b>{p.tunnel.hostname}</b> to the new tunnel</> : ''}</span></li>
            <li><span><b>Clean up</b> {p.source.name}: remove the old containers{p.tunnel && !p.tunnel.same ? ' and the route on the previous tunnel' : ''}</span></li>
          </ol>
          <div class="small row" style={{ gap: 6, color: 'var(--success)' }}>
            <ShieldCheck size={14} /> If any step fails, DockElement rolls back and restarts the stack on {p.source.name}.
          </div>

          <h4 class="migrate-h">Data</h4>
          {p.data.length ? (
            <table class="table compact">
              <thead>
                <tr><th>Service</th><th>Path in container</th><th>Stored in</th><th /></tr>
              </thead>
              <tbody>
                {p.data.map((d) => {
                  const k = KIND[d.kind] || { icon: HardDrive, label: d.kind };
                  return (
                    <tr key={`${d.service}:${d.destination}`}>
                      <td>{d.service}</td>
                      <td class="mono small">{d.destination}{d.readOnly ? <Badge plain>ro</Badge> : null}</td>
                      <td class="small">
                        <span class="row" style={{ gap: 6, flexWrap: 'nowrap' }} title={d.source}>
                          <k.icon size={14} /> {k.label} <span class="mono muted truncate" style={{ maxWidth: 220 }}>{d.kind === 'anonymous' ? d.source.slice(0, 12) : d.source}</span>
                        </span>
                      </td>
                      <td class="actions">{d.action === 'copy' ? <Badge color="green">Copy + verify</Badge> : <Badge title={d.note}>Skip</Badge>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div class="small text-2">No volumes or bind mounts - only the configuration moves.</div>
          )}

          {p.tunnel && (
            <>
              <h4 class="migrate-h">Cloudflare tunnel</h4>
              {needsTunnel ? (
                <div class="stack-v">
                  <Alert type="warning" icon={Waypoints}>
                    No tunnel is assigned to <b>{p.target.name}</b>. Choose the tunnel whose connector runs there; <b>{p.tunnel.hostname}</b> is moved to it.
                  </Alert>
                  <TunnelPicker value={tunnel} onChange={setTunnel} />
                  {isAdmin && (
                    <label class="check-line">
                      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} />
                      Assign this tunnel to {p.target.name} for future stacks
                    </label>
                  )}
                </div>
              ) : (
                <div class="migrate-tunnel">
                  <Globe size={15} />
                  <b>{p.tunnel.hostname}</b>
                  <Badge plain>{p.tunnel.current.tunnelName}</Badge>
                  <ArrowRight size={14} class="muted" />
                  <Badge color="blue">{p.tunnel.next.tunnelName}</Badge>
                  <span class="small muted">{p.tunnel.source === 'assigned' ? `assigned to ${p.target.name}` : ''}</span>
                </div>
              )}
            </>
          )}

          <label class="check-line">
            <input type="checkbox" checked={removeSource} onChange={(e) => setRemoveSource(e.currentTarget.checked)} />
            Delete the stack's volumes and files on {p.source.name} after the copy is verified (otherwise they are kept as a backup)
          </label>
        </>
      )}
    </Modal>
  );
}
