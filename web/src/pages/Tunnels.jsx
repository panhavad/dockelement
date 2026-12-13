import { useEffect, useState } from 'preact/hooks';
import { Cloud, KeyRound, Tag, Trash2, CirclePlus, Plug, Waypoints, Route, Globe, Play, RefreshCw, Container, Info, ExternalLink, Server, Layers, Hash, RadioTower, ShieldCheck, TriangleAlert, CircleCheck, CircleX } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, useApp, appStore, currentEnv, toast, setEnv, loadEnvironments } from '../state.js';
import { Link, navigate } from '../router.jsx';
import { Card, Badge, Button, IconButton, Empty, Modal, Field, Input, PasswordInput, Select, Alert, confirmDialog, Spinner } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { timeAgo, containerName } from '../util.js';

const STATUS_COLOR = { healthy: 'green', degraded: 'amber', inactive: '', down: 'red' };

function RequiredPermissions() {
  return (
    <Alert icon={Info}>
      <div>Required token permissions (Cloudflare dashboard &gt; My Profile &gt; API Tokens &gt; Create Custom Token):</div>
      <ul class="perm-list">
        <li><b>Account &gt; Cloudflare Tunnel &gt; Edit</b> - newer dashboards call it <b>Cloudflare One Connector: cloudflared &gt; Edit</b>. <i>Read</i> is not enough to publish hostnames.</li>
        <li><b>Zone &gt; DNS &gt; Edit</b> and <b>Zone &gt; Zone &gt; Read</b> for the domains you publish on</li>
        <li><b>Account &gt; Account Settings &gt; Read</b> (optional, lets DockElement find your account)</li>
      </ul>
    </Alert>
  );
}

/** Result of the permission probe stored on a connection. */
function PermissionReport({ permissions }) {
  if (!permissions) return null;
  const checks = permissions.accounts.flatMap((a) => a.checks.map((c) => ({ ...c, account: permissions.accounts.length > 1 ? a.accountName : '' })));
  return (
    <div class="stack-v" style={{ gap: 6 }}>
      {permissions.accounts.filter((a) => a.error).map((a) => <Alert key={a.accountId} type="danger">{a.accountName}: {a.error}</Alert>)}
      {checks.map((c) => (
        <div key={`${c.account}${c.key}`} class="row small" style={{ gap: 6, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          {c.ok ? <CircleCheck size={15} color="var(--success)" style={{ flex: 'none' }} /> : <CircleX size={15} color="var(--danger)" style={{ flex: 'none' }} />}
          <span>
            {c.account && <b>{c.account}: </b>}
            {c.label}
            {!c.ok && <span class="muted"> - missing{c.detail ? ` (${c.detail})` : ''}</span>}
          </span>
        </div>
      ))}
      <span class="small muted">Checked {timeAgo(permissions.checkedAt)}. Write access is tested with requests Cloudflare rejects, so nothing is changed.</span>
    </div>
  );
}

function UpdateTokenModal({ conn, onClose, onDone }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.patch(`/api/cloudflare/accounts/${conn.id}`, { token });
      setResult(r.connection);
      if (r.connection.permissions && r.connection.permissions.ok) {
        toast.success('Token updated - all permissions present');
        onDone(r.connection);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Update token of ${conn.label}`}
      icon={KeyRound}
      wide
      onClose={() => (result ? onDone(result) : onClose())}
      footer={<><Button variant="outline" onClick={() => (result ? onDone(result) : onClose())}>{result ? 'Close' : 'Cancel'}</Button><Button variant="primary" icon={KeyRound} loading={busy} disabled={token.length < 20} onClick={submit}>Save token</Button></>}
    >
      {error && <Alert type="danger">{error}</Alert>}
      <div class="small text-2">Replaces the API token of this connection. Stacks, environments and tunnels that use it stay linked.</div>
      <Field label="New API token">
        <PasswordInput icon={KeyRound} value={token} onInput={(v) => setToken(v.trim())} placeholder="Cloudflare API token" autoFocus />
      </Field>
      {result && result.permissions && !result.permissions.ok ? (
        <>
          <Alert type="warning" icon={TriangleAlert}>The token was saved, but it still lacks some permissions:</Alert>
          <PermissionReport permissions={result.permissions} />
        </>
      ) : (
        <RequiredPermissions />
      )}
    </Modal>
  );
}

function ConnectModal({ onClose, onDone }) {
  const [f, setF] = useState({ token: '', label: '', accountId: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.post('/api/cloudflare/accounts', { token: f.token, label: f.label || undefined, accountId: f.accountId || undefined });
      const p = r.connection.permissions;
      if (p && !p.ok) toast(`Connected, but the token lacks: ${p.missing.join('; ')}`, 'error', 12000);
      onDone(r.connection);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Connect Cloudflare" icon={Cloud} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={Plug} loading={busy} disabled={!f.token} onClick={submit}>Connect</Button></>}>
      {error && <Alert type="danger">{error}</Alert>}
      <Field label="API token" help="Stored encrypted. Create it in Cloudflare under My Profile > API Tokens.">
        <PasswordInput icon={KeyRound} value={f.token} onInput={(v) => setF({ ...f, token: v.trim() })} placeholder="Cloudflare API token" autoFocus />
      </Field>
      <div class="grid grid-2">
        <Field label="Label (optional)">
          <Input icon={Tag} value={f.label} onInput={(v) => setF({ ...f, label: v })} placeholder="Personal" />
        </Field>
        <Field label="Account ID (optional)" help="Only needed when the token cannot list accounts.">
          <Input icon={Hash} value={f.accountId} onInput={(v) => setF({ ...f, accountId: v.trim() })} placeholder="32 character ID" />
        </Field>
      </div>
      <RequiredPermissions />
    </Modal>
  );
}

/** Picks the environment a tunnel connector runs on (defaults to the one the tunnel is assigned to). */
function RunConnectorModal({ tunnel, network, connectors, onClose, onRun, busy }) {
  const envs = appStore.get().environments || [];
  const assigned = envs.find((e) => e.assignedTunnel && e.assignedTunnel.tunnelId === tunnel.id);
  const [envId, setEnvId] = useState((assigned || currentEnv(appStore.get())).id);
  const existing = connectors.filter((c) => c.tunnelId === tunnel.id && c.envId === envId);
  return (
    <Modal title={`Run connector for ${tunnel.name}`} icon={Play} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={Play} loading={busy} onClick={() => onRun(envId)}>Run connector</Button></>}>
      <Field label="Environment" help={`cloudflared runs on the "${network}" network of that host and serves the stacks published there.`}>
        <Select icon={RadioTower} value={envId} onChange={setEnvId} options={envs.map((e) => ({ value: e.id, label: `${e.name}${e.assignedTunnel && e.assignedTunnel.tunnelId === tunnel.id ? ' (tunnel assigned here)' : ''}${e.status && e.status.online === false ? ' - offline' : ''}` }))} />
      </Field>
      <div class="small text-2">
        Runs <code>cloudflare/cloudflared:latest tunnel --no-autoupdate --protocol http2 --edge-ip-version 4 run --token &lt;TOKEN&gt;</code> with restart policy <code>unless-stopped</code>.
        {existing.length > 0 && <> The existing connector <b>{existing.map((c) => c.name).join(', ')}</b> on this environment is {existing.some((c) => c.managed) ? 'replaced' : 'left as is (not started by DockElement)'}.</>}
      </div>
    </Modal>
  );
}

function RouteModal({ conn, accountId, tunnel, onClose, onDone, envId, network }) {
  const envName = ((appStore.get().environments || []).find((e) => e.id === envId) || {}).name || envId;
  const all = useApi(`/api/docker/containers/json?all=1&env=${encodeURIComponent(envId)}`);
  const containers = (all.data || []).filter((c) => c.State === 'running' && Object.keys((c.NetworkSettings && c.NetworkSettings.Networks) || {}).includes(network) && !/cloudflared/i.test(c.Image || '') && !(c.Labels || {})['dockelement.tunnel']);
  const zones = useApi(`/api/cloudflare/accounts/${conn.id}/zones?accountId=${accountId}`);
  const [f, setF] = useState({ subdomain: '', zoneId: '', service: 'http://' });
  const [busy, setBusy] = useState(false);
  const zone = zones.data && zones.data.zones.find((z) => z.id === f.zoneId);
  const hostname = zone ? (f.subdomain ? `${f.subdomain}.${zone.name}` : zone.name) : '';
  const submit = async () => {
    setBusy(true);
    try {
      await api.put(`/api/cloudflare/accounts/${conn.id}/tunnels/${tunnel.id}/routes`, { accountId, hostname, service: f.service, zoneId: f.zoneId });
      onDone();
    } catch (err) {
      alertErr(err);
    } finally {
      setBusy(false);
    }
  };
  const [err, alertErr] = useState(null);
  return (
    <Modal title={`Add public hostname to ${tunnel.name}`} icon={Route} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={CirclePlus} loading={busy} disabled={!hostname || f.service.length < 10} onClick={submit}>Add route</Button></>}>
      {err && <Alert type="danger">{err.message}</Alert>}
      <div class="grid grid-2">
        <Field label="Subdomain">
          <Input icon={Globe} value={f.subdomain} onInput={(v) => setF({ ...f, subdomain: v.toLowerCase().replace(/[^a-z0-9.-]/g, '') })} placeholder="app" autoFocus />
        </Field>
        <Field label="Domain">
          <Select icon={Globe} value={f.zoneId} onChange={(v) => setF({ ...f, zoneId: v })} options={((zones.data && zones.data.zones) || []).map((z) => ({ value: z.id, label: z.name }))} placeholder={zones.loading ? 'Loading...' : 'Select a domain'} />
        </Field>
      </div>
      <Field label="Service" help="Container name and port on the tunnel network, e.g. http://my-app-web-1:80">
        <Input icon={Server} value={f.service} onInput={(v) => setF({ ...f, service: v.trim() })} placeholder="http://container:port" />
      </Field>
      {containers.length > 0 && (
        <div class="row small">
          <span class="muted">Containers on the tunnel network of {envName}:</span>
          {containers.map((c) => (
            <button type="button" class="chip" key={c.Id} onClick={() => setF({ ...f, service: `http://${containerName(c)}:${((c.Ports || [])[0] || {}).PrivatePort || 80}` })}>
              <Container size={12} />
              {containerName(c)}
            </button>
          ))}
        </div>
      )}
      {hostname && <span class="hostname-preview"><Globe size={13} />https://{hostname}</span>}
    </Modal>
  );
}

export function Tunnels() {
  const { user, authState } = useApp();
  const conns = useApi('/api/cloudflare/accounts');
  const [connectOpen, setConnectOpen] = useState(false);
  const [connId, setConnId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [routesFor, setRoutesFor] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [routeOpen, setRouteOpen] = useState(false);
  const [updating, setUpdating] = useState(null);
  const [busy, run] = useAction();

  const list = (conns.data && conns.data.connections) || [];
  // connections saved before permission checks existed are checked once, quietly
  useEffect(() => {
    const unchecked = list.filter((c) => !c.permissions);
    if (!unchecked.length) return;
    Promise.all(unchecked.map((c) => api.post(`/api/cloudflare/accounts/${c.id}/check`).catch(() => null))).then(() => conns.reload(true));
  }, [conns.data]);
  const conn = list.find((c) => c.id === connId) || list[0];
  const acct = accountId || (conn && conn.accounts[0] && conn.accounts[0].id) || '';
  const tunnels = useApi(conn && acct ? `/api/cloudflare/accounts/${conn.id}/tunnels?accountId=${acct}` : null, { interval: 30000 });
  const routes = useApi(conn && acct && routesFor ? `/api/cloudflare/accounts/${conn.id}/tunnels/${routesFor.id}/routes?accountId=${acct}` : null);
  const connectors = useApi('/api/cloudflare/connectors', { interval: 30000 });
  const stacks = useApi('/api/stacks');
  const settings = { tunnelNetwork: (authState && authState.tunnelNetwork) || 'tunnel_net' };
  const [running, setRunning] = useState(null);
  useRefresh(() => [conns, tunnels, routes, connectors].forEach((x) => x.reload(true)));

  const connectorList = (connectors.data && connectors.data.connectors) || [];
  const connectorsFor = (t) => connectorList.filter((c) => c.tunnelId === t.id);
  const stacksFor = (t) => ((stacks.data && stacks.data.stacks) || []).filter((s) => s.tunnel && s.tunnel.tunnelId === t.id);
  // hostnames of a tunnel point at containers on the host its connector runs on
  const routeEnv = (t) => {
    const envs = appStore.get().environments || [];
    const c = connectorsFor(t).find((x) => x.state === 'running') || connectorsFor(t)[0];
    const assigned = envs.find((e) => e.assignedTunnel && e.assignedTunnel.tunnelId === t.id);
    return (c && c.envId) || (assigned && assigned.id) || currentEnv(appStore.get()).id;
  };
  const openContainer = (c) => {
    if (c.envId !== appStore.get().envId) setEnv(c.envId);
    navigate(`/app/containers/${c.containerId}`);
  };

  const checkConn = (c) =>
    run(`chk-${c.id}`, async () => {
      const r = await api.post(`/api/cloudflare/accounts/${c.id}/check`);
      conns.reload(true);
      const p = r.connection.permissions;
      toast(p.ok ? `${c.label}: all permissions present` : `${c.label} lacks: ${p.missing.join('; ')}`, p.ok ? 'success' : 'error', p.ok ? 4000 : 12000);
    });
  const removeConn = async (c) => {
    if (!(await confirmDialog({ title: `Disconnect ${c.label}?`, message: 'The API token is removed from DockElement. Tunnels keep running in Cloudflare.', danger: true, confirmText: 'Disconnect', confirmIcon: Trash2 }))) return;
    await run(c.id, async () => {
      await api.del(`/api/cloudflare/accounts/${c.id}`);
      setConnId('');
      conns.reload(true);
    }, 'Cloudflare disconnected');
  };
  const createTunnel = () =>
    run('create', async () => {
      await api.post(`/api/cloudflare/accounts/${conn.id}/tunnels`, { accountId: acct, name: newName });
      setCreateOpen(false);
      setNewName('');
      tunnels.reload(true);
    }, 'Tunnel created');
  const deleteTunnel = async (t) => {
    if (!(await confirmDialog({ title: `Delete tunnel ${t.name}?`, message: 'The tunnel is deleted in Cloudflare. Stop its connector first; public hostnames on it stop working.', danger: true, confirmText: 'Delete tunnel', confirmIcon: Trash2 }))) return;
    await run(`del-${t.id}`, async () => {
      await api.del(`/api/cloudflare/accounts/${conn.id}/tunnels/${t.id}?accountId=${acct}`);
      if (routesFor && routesFor.id === t.id) setRoutesFor(null);
      tunnels.reload(true);
    }, 'Tunnel deleted');
  };
  const runConnector = (t, envId) => {
    const env = (appStore.get().environments || []).find((e) => e.id === envId) || { id: envId, name: envId };
    return run(`conn-${t.id}`, async () => {
      await api.post(`/api/cloudflare/accounts/${conn.id}/tunnels/${t.id}/connector`, { accountId: acct, tunnelName: t.name, envId });
      setRunning(null);
      connectors.reload(true);
      loadEnvironments();
      setTimeout(() => tunnels.reload(true), 3000);
    }, `Connector started on ${env.name}`);
  };
  const removeRoute = async (r) => {
    if (!(await confirmDialog({ title: `Remove ${r.hostname}?`, message: 'The ingress rule is removed from the tunnel.', danger: true, confirmText: 'Remove', confirmIcon: Trash2 }))) return;
    await run(`r-${r.hostname}`, async () => {
      await api.del(`/api/cloudflare/accounts/${conn.id}/tunnels/${routesFor.id}/routes?accountId=${acct}&hostname=${encodeURIComponent(r.hostname)}`);
      routes.reload(true);
    }, 'Route removed');
  };

  return (
    <div class="page">
      <PageHead icon={Cloud} title="Tunnels" actions={<Button variant="primary" icon={CirclePlus} onClick={() => setConnectOpen(true)}>Connect Cloudflare</Button>} />
      <Card title="Cloudflare connections" icon={Cloud} hint={`${list.length} connected · shared by all environments`} bodyClass="">
        {list.length === 0 ? (
          <Empty icon={Cloud} title={conns.loading ? 'Loading...' : 'Cloudflare is not connected'}>
            Connect with an API token to manage tunnels and publish stacks on your domains.
            <div style={{ marginTop: 10 }}>
              <Button variant="soft" icon={Plug} onClick={() => setConnectOpen(true)}>Connect Cloudflare</Button>
            </div>
          </Empty>
        ) : (
          <div class="grid grid-2" style={{ padding: 12 }}>
            {list.map((c) => (
              <div key={c.id} class="card conn-card" style={conn && conn.id === c.id ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 2px var(--primary-soft)' } : { cursor: 'pointer' }} onClick={() => { setConnId(c.id); setAccountId(''); setRoutesFor(null); }}>
                <div class="avatar"><Cloud size={16} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }} class="truncate">{c.label}</div>
                  <div class="small muted truncate">
                    {c.accounts.length} account(s) · added {timeAgo(c.createdAt)}
                    {user && user.role === 'admin' && c.ownerId !== user.id ? ` · owner ${c.owner}` : ''}
                  </div>
                  {c.permissions && (
                    <div style={{ marginTop: 4 }}>
                      {c.permissions.ok ? (
                        <Badge color="green"><ShieldCheck size={12} /> Permissions OK</Badge>
                      ) : (
                        <Badge color="amber" title={c.permissions.missing.join('\n')}><TriangleAlert size={12} /> Missing permissions</Badge>
                      )}
                    </div>
                  )}
                </div>
                <IconButton size="sm" icon={ShieldCheck} title="Check token permissions" loading={busy === `chk-${c.id}`} onClick={(e) => { e.stopPropagation(); checkConn(c); }} />
                <IconButton size="sm" icon={KeyRound} title="Update token" onClick={(e) => { e.stopPropagation(); setUpdating(c); }} />
                <IconButton size="sm" variant="danger" icon={Trash2} title="Disconnect" loading={busy === c.id} onClick={(e) => { e.stopPropagation(); removeConn(c); }} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {conn && conn.permissions && !conn.permissions.ok && (
        <Card title={`${conn.label}: the API token is missing permissions`} icon={TriangleAlert} actions={<Button size="sm" variant="primary" icon={KeyRound} onClick={() => setUpdating(conn)}>Update token</Button>}>
          <div class="stack-v">
            <div class="small text-2">
              Listing tunnels works, but publishing hostnames (stack deploys, adding routes) fails with Cloudflare <i>Authentication error</i> until the token has these permissions. Edit the token in Cloudflare (My Profile &gt; API Tokens) or create a new one, then click <b>Update token</b> - stacks stay linked.
            </div>
            <PermissionReport permissions={conn.permissions} />
          </div>
        </Card>
      )}

      {conn && (
        <Card
          title="Tunnels"
          icon={Waypoints}
          noBody
          actions={
            <>
              {conn.accounts.length > 1 && (
                <div style={{ width: 220 }}>
                  <Select size="sm" icon={Cloud} value={acct} onChange={(v) => { setAccountId(v); setRoutesFor(null); }} options={conn.accounts.map((a) => ({ value: a.id, label: a.name }))} />
                </div>
              )}
              <IconButton icon={RefreshCw} title="Refresh" onClick={() => tunnels.reload()} />
              <Button size="sm" variant="soft" icon={CirclePlus} onClick={() => setCreateOpen(true)}>Create tunnel</Button>
            </>
          }
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Connector</th>
                  <th>Linked</th>
                  <th>Created</th>
                  <th class="actions" />
                </tr>
              </thead>
              <tbody>
                {tunnels.loading && !tunnels.data ? (
                  <tr><td colSpan={6}><Empty icon={Waypoints} title="Loading tunnels..."><Spinner /></Empty></td></tr>
                ) : tunnels.error ? (
                  <tr><td colSpan={6}><Alert type="danger">{tunnels.error.message}</Alert></td></tr>
                ) : !(tunnels.data && tunnels.data.tunnels.length) ? (
                  <tr><td colSpan={6}><Empty icon={Waypoints} title="No tunnels yet">Create a tunnel, run its connector, then link stacks to it.</Empty></td></tr>
                ) : (
                  tunnels.data.tunnels.map((t) => {
                    const cns = connectorsFor(t);
                    const ls = stacksFor(t);
                    return (
                      <tr key={t.id} class={routesFor && routesFor.id === t.id ? 'selected' : ''}>
                        <td class="name-cell">{t.name}<small class="mono">{t.id}</small></td>
                        <td><Badge color={STATUS_COLOR[t.status] || ''}>{t.status}</Badge> <span class="small muted">{t.connections} conn.</span></td>
                        <td>
                          {cns.length ? (
                            <span class="stack-v" style={{ gap: 3 }}>
                              {cns.map((c) => (
                                <a key={`${c.envId}${c.containerId}`} href={`/app/containers/${c.containerId}`} class="row small" style={{ gap: 4, flexWrap: 'nowrap' }} title={c.managed ? 'Started by DockElement' : 'Started outside DockElement (recognised from its tunnel token)'} onClick={(e) => { e.preventDefault(); openContainer(c); }}>
                                  <span class={`dot ${c.state === 'running' ? 'green' : 'red'}`} />
                                  {c.name}
                                  <Badge plain><RadioTower size={11} /> {c.envName}</Badge>
                                </a>
                              ))}
                            </span>
                          ) : (
                            <span class="muted small">{connectors.loading && !connectors.data ? 'Checking...' : 'No connector found'}</span>
                          )}
                        </td>
                        <td>
                          {(appStore.get().environments || []).filter((x) => x.tunnel && x.tunnel.tunnelId === t.id).map((x) => <Link key={x.id} href="/app/environments" class="chip primary" style={{ marginRight: 4, textDecoration: 'none' }}><RadioTower size={12} />{x.name}</Link>)}
                          {ls.length ? ls.map((s) => <Link key={s.id} href={`/app/stacks/${s.id}`} class="chip" style={{ marginRight: 4, textDecoration: 'none' }}><Layers size={12} />{s.name}</Link>) : !(appStore.get().environments || []).some((x) => x.tunnel && x.tunnel.tunnelId === t.id) && <span class="muted small">-</span>}
                        </td>
                        <td class="small text-2">{timeAgo(t.createdAt)}</td>
                        <td class="actions">
                          <Button size="sm" variant={routesFor && routesFor.id === t.id ? 'soft' : 'plain'} icon={Route} onClick={() => setRoutesFor(routesFor && routesFor.id === t.id ? null : t)}>Hostnames</Button>
                          <IconButton size="sm" variant="success" icon={Play} title="Run connector" loading={busy === `conn-${t.id}`} onClick={() => setRunning(t)} />
                          <IconButton size="sm" variant="danger" icon={Trash2} title="Delete tunnel" loading={busy === `del-${t.id}`} onClick={() => deleteTunnel(t)} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {conn && routesFor && (
        <Card title={`Public hostnames - ${routesFor.name}`} icon={Route} noBody actions={<Button size="sm" variant="soft" icon={CirclePlus} onClick={() => setRouteOpen(true)}>Add hostname</Button>}>
          <table class="table">
            <thead>
              <tr><th>Hostname</th><th>Service</th><th>Stack</th><th class="actions" /></tr>
            </thead>
            <tbody>
              {routes.loading && !routes.data ? (
                <tr><td colSpan={4}><Empty icon={Route} title="Loading..."><Spinner /></Empty></td></tr>
              ) : !(routes.data && routes.data.routes.length) ? (
                <tr><td colSpan={4}><Empty icon={Route} title="No public hostnames">Add one manually or link a stack to this tunnel.</Empty></td></tr>
              ) : (
                routes.data.routes.map((r) => {
                  const s = ((stacks.data && stacks.data.stacks) || []).find((x) => x.tunnel && x.tunnel.hostname === r.hostname);
                  return (
                    <tr key={r.hostname}>
                      <td class="name-cell"><a href={`https://${r.hostname}`} target="_blank" rel="noopener noreferrer" class="row" style={{ gap: 4 }}><Globe size={13} />{r.hostname}<ExternalLink size={11} /></a></td>
                      <td class="mono small">{r.service}</td>
                      <td>{s ? <Link href={`/app/stacks/${s.id}`} class="chip" style={{ textDecoration: 'none' }}><Layers size={12} />{s.name}</Link> : <span class="muted small">manual</span>}</td>
                      <td class="actions"><IconButton size="sm" variant="danger" icon={Trash2} title={s ? 'Managed by a stack - edit the stack instead' : 'Remove'} disabled={!!s} loading={busy === `r-${r.hostname}`} onClick={() => removeRoute(r)} /></td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </Card>
      )}

      <Card title="How publishing works" icon={Info}>
        <div class="text-2 small" style={{ lineHeight: 1.7 }}>
          1. Connect Cloudflare and create a tunnel (or use an existing one). 2. Click <b>Run connector</b> and pick the environment: <code>cloudflared</code> starts on the <code>{settings.tunnelNetwork}</code> network of that host.
          3. In a stack, enable <b>Publish with Cloudflare Tunnel</b> and pick the tunnel, service, port and hostname. On deploy DockElement attaches the service to <code>{settings.tunnelNetwork}</code>, adds the ingress rule and creates a proxied DNS record, so the URL works right away.
          Cloudflare connections, tunnels and hostnames are shared by all environments; the connector column lists the connectors found on every environment.
        </div>
      </Card>

      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} onDone={(c) => { setConnectOpen(false); setConnId(c.id); conns.reload(true); }} />}
      {updating && <UpdateTokenModal conn={updating} onClose={() => setUpdating(null)} onDone={() => { setUpdating(null); conns.reload(true); tunnels.reload(true); }} />}
      {createOpen && (
        <Modal title="Create tunnel" icon={Waypoints} onClose={() => setCreateOpen(false)} footer={<><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button variant="primary" icon={CirclePlus} loading={busy === 'create'} disabled={!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(newName)} onClick={createTunnel}>Create</Button></>}>
          <Field label="Tunnel name" help="Remotely managed tunnel; routes are configured from DockElement.">
            <Input icon={Waypoints} value={newName} onInput={(v) => setNewName(v.trim())} placeholder="home-server" autoFocus />
          </Field>
        </Modal>
      )}
      {routeOpen && conn && routesFor && <RouteModal conn={conn} accountId={acct} tunnel={routesFor} envId={routeEnv(routesFor)} network={settings.tunnelNetwork} onClose={() => setRouteOpen(false)} onDone={() => { setRouteOpen(false); routes.reload(true); }} />}
      {running && <RunConnectorModal tunnel={running} network={settings.tunnelNetwork} connectors={connectorList} busy={busy === `conn-${running.id}`} onClose={() => setRunning(null)} onRun={(envId) => runConnector(running, envId)} />}
    </div>
  );
}
