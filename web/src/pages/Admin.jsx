import { useEffect, useState } from 'preact/hooks';
import {
  Users, UserPlus, UserCheck, Pencil, KeyRound, ShieldOff, Trash2, CalendarPlus, Calendar, Mail, User, Lock, Shield, Ticket, Copy, Ban, Sparkles,
  Hash, StickyNote, Settings, Save, Globe, LayoutTemplate, UserRoundPlus, Timer, Network, History, Search, Infinity as InfinityIcon, Dices, Server, CircleCheck, Eraser, ShieldCheck,
} from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, useApp, toast, appStore, loadEnvironments, runBulk } from '../state.js';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, Modal, Field, Input, PasswordInput, Select, Switch, Alert, GoogleIcon, confirmDialog, BulkBar } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { formatDate, timeAgo, copyText } from '../util.js';

const STATE_BADGE = { active: ['green', 'Active'], pending: ['amber', 'Pending approval'], expired: ['red', 'Expired'], totp_required: ['amber', '2FA setup required'] };
const toDateInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');
const fromDateInput = (v) => (v ? new Date(`${v}T23:59:59`).toISOString() : null);
const randomPassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const arr = crypto.getRandomValues(new Uint32Array(14));
  return Array.from(arr, (n) => chars[n % chars.length]).join('');
};

function UserModal({ user, onClose, onDone }) {
  const isNew = !user;
  const [f, setF] = useState(isNew ? { username: '', email: '', password: randomPassword(), role: 'user', expires: '' } : { email: user.email, role: user.role, approved: user.approved, expires: toDateInput(user.expiresAt) });
  const [busy, setBusy] = useState(false);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const submit = async () => {
    setBusy(true);
    try {
      if (isNew) await api.post('/api/admin/users', { username: f.username, email: f.email, password: f.password, role: f.role, expiresAt: fromDateInput(f.expires) });
      else await api.patch(`/api/admin/users/${user.id}`, { email: f.email, role: f.role, approved: f.approved, ...(user.id !== appStore.get().user.id ? { expiresAt: f.role === 'admin' ? null : fromDateInput(f.expires) } : {}) });
      toast.success(isNew ? `User ${f.username} created` : 'User updated');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  const self = user && user.id === appStore.get().user.id;
  return (
    <Modal title={isNew ? 'Add user' : `Edit ${user.username}`} icon={isNew ? UserPlus : Pencil} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={Save} loading={busy} onClick={submit}>{isNew ? 'Create user' : 'Save changes'}</Button></>}>
      {isNew && (
        <Field label="Username">
          <Input icon={User} value={f.username} onInput={(v) => set({ username: v.trim() })} placeholder="jane.doe" autoFocus />
        </Field>
      )}
      <Field label="Email (optional)">
        <Input icon={Mail} value={f.email} onInput={(v) => set({ email: v.trim() })} placeholder="jane@example.com" />
      </Field>
      {isNew && (
        <Field label="Initial password" help="Share it securely; the user can change it in Account settings.">
          <PasswordInput icon={Lock} value={f.password} onInput={(v) => set({ password: v })} end={null} />
          <div style={{ marginTop: 4 }}>
            <Button size="sm" icon={Dices} onClick={() => set({ password: randomPassword() })}>Generate</Button>
            <Button size="sm" icon={Copy} onClick={() => copyText(f.password).then(() => toast.success('Password copied'))}>Copy</Button>
          </div>
        </Field>
      )}
      <div class="grid grid-2">
        <Field label="Role">
          <Select icon={Shield} value={f.role} onChange={(v) => set({ role: v })} options={[{ value: 'user', label: 'User' }, { value: 'admin', label: 'Administrator' }]} disabled={self} />
        </Field>
        <Field label="Expires on" help={f.role === 'admin' ? 'Administrators never expire.' : 'Leave empty for no expiry.'}>
          <Input icon={Calendar} type="date" value={f.expires} onInput={(v) => set({ expires: v })} disabled={f.role === 'admin' || self} />
        </Field>
      </div>
      {!isNew && !self && f.role !== 'admin' && <Switch checked={f.approved} onChange={(v) => set({ approved: v })} label="Approved (can use DockElement)" />}
    </Modal>
  );
}

function PasswordModal({ user, onClose }) {
  const [pw, setPw] = useState(randomPassword());
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.post(`/api/admin/users/${user.id}/password`, { password: pw });
      toast.success(`Password reset for ${user.username}. Their sessions were signed out.`);
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Reset password for ${user.username}`} icon={KeyRound} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={KeyRound} loading={busy} disabled={pw.length < 8} onClick={submit}>Reset password</Button></>}>
      <Field label="New password" help="All active sessions of this user are signed out.">
        <PasswordInput icon={Lock} value={pw} onInput={setPw} />
      </Field>
      <div class="row">
        <Button size="sm" icon={Dices} onClick={() => setPw(randomPassword())}>Generate</Button>
        <Button size="sm" icon={Copy} onClick={() => copyText(pw).then(() => toast.success('Password copied'))}>Copy</Button>
      </div>
    </Modal>
  );
}

function RenewModal({ user, onClose, onDone }) {
  const [days, setDays] = useState('30');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const renew = async (body) => {
    setBusy(true);
    try {
      await api.post(`/api/admin/users/${user.id}/renew`, body);
      toast.success(`${user.username} renewed`);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Renew ${user.username}`} icon={CalendarPlus} onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      <div class="text-2 small">Current expiry: <b>{user.expiresAt ? `${formatDate(user.expiresAt, false)} (${timeAgo(user.expiresAt)})` : 'No expiry'}</b>. Extensions start from today when the account is already expired.</div>
      <div class="row">
        {[30, 90, 180, 365].map((d) => (
          <Button key={d} variant="soft" icon={CalendarPlus} loading={busy} onClick={() => renew({ days: d })}>+{d} days</Button>
        ))}
      </div>
      <div class="row-end">
        <Field label="Custom days" style={{ width: 160 }}>
          <Input icon={Hash} type="number" min="1" value={days} onInput={setDays} />
        </Field>
        <Button variant="primary" icon={CalendarPlus} loading={busy} onClick={() => renew({ days: Number(days) })}>Extend</Button>
      </div>
      <div class="row-end">
        <Field label="Or set a specific date" style={{ width: 200 }}>
          <Input icon={Calendar} type="date" value={date} onInput={setDate} />
        </Field>
        <Button variant="primary" icon={Calendar} loading={busy} disabled={!date} onClick={() => renew({ expiresAt: fromDateInput(date) })}>Set date</Button>
        <Button icon={InfinityIcon} loading={busy} onClick={() => renew({ lifetime: true })}>Remove expiry</Button>
      </div>
    </Modal>
  );
}

export function AdminUsers() {
  const { user: me } = useApp();
  const users = useApi('/api/admin/users', { interval: 20000 });
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [modal, setModal] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [busy, run] = useAction();
  useRefresh(() => users.reload(true));
  const all = (users.data && users.data.users) || [];
  const count = (st) => all.filter((u) => (st === 'admin' ? u.role === 'admin' : u.state === st)).length;
  const rows = all.filter((u) => {
    if (filter === 'admin' && u.role !== 'admin') return false;
    if (!['all', 'admin'].includes(filter) && u.state !== filter) return false;
    return !q || u.username.toLowerCase().includes(q.toLowerCase()) || (u.email || '').toLowerCase().includes(q.toLowerCase());
  });
  const done = () => {
    setModal(null);
    users.reload(true);
  };
  const approve = (u) => run(`a-${u.id}`, async () => { await api.patch(`/api/admin/users/${u.id}`, { approved: true }); users.reload(true); }, `${u.username} approved`);
  const reset2fa = async (u) => {
    if (!(await confirmDialog({ title: `Reset 2FA for ${u.username}?`, message: 'Their authenticator app will no longer be required. They can set it up again from Account settings.', confirmText: 'Reset 2FA', confirmIcon: ShieldOff, danger: true }))) return;
    run(`t-${u.id}`, async () => { await api.post(`/api/admin/users/${u.id}/reset-2fa`); users.reload(true); }, '2FA reset');
  };
  const sel = rows.filter((u) => picked.has(u.id) && u.id !== me.id);
  const selPending = sel.filter((u) => !u.approved);
  const bulkApprove = () =>
    run('bulk', async () => {
      await runBulk(selPending, (u) => api.patch(`/api/admin/users/${u.id}`, { approved: true }), { done: 'Users approved', name: (u) => u.username });
      setPicked(new Set());
      users.reload(true);
    });
  const bulkRemove = async () => {
    if (!(await confirmDialog({ title: `Remove ${sel.length} user(s)?`, message: `${sel.map((u) => u.username).join(', ')} and all their sessions are deleted. Stacks they created keep running.`, confirmText: 'Remove users', confirmIcon: Trash2, danger: true }))) return;
    await run('bulk', async () => {
      await runBulk(sel, (u) => api.del(`/api/admin/users/${u.id}`), { done: 'Users removed', name: (u) => u.username });
      setPicked(new Set());
      users.reload(true);
    });
  };
  const remove = async (u) => {
    if (!(await confirmDialog({ title: `Remove ${u.username}?`, message: 'The account and all its sessions are deleted. Stacks they created keep running.', confirmText: 'Remove user', confirmIcon: Trash2, danger: true }))) return;
    run(`d-${u.id}`, async () => { await api.del(`/api/admin/users/${u.id}`); users.reload(true); }, 'User removed');
  };
  return (
    <div class="page">
      <PageHead crumbs={[{ label: 'Administration' }]} title="Users" actions={<Button variant="primary" icon={UserPlus} onClick={() => setModal({ type: 'user' })}>Add user</Button>} />
      {count('pending') > 0 && (
        <Alert type="warning" icon={UserCheck}>
          <b>{count('pending')} user(s) waiting for approval.</b> They can sign in but cannot use any feature until approved.
        </Alert>
      )}
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 280 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Search users" />
          </div>
          {[['all', `All ${all.length}`], ['pending', `Pending ${count('pending')}`], ['active', `Active ${count('active')}`], ['expired', `Expired ${count('expired')}`], ['admin', `Admins ${count('admin')}`]].map(([k, l]) => (
            <button key={k} type="button" class={`chip ${filter === k ? 'primary' : ''}`} onClick={() => setFilter(k)}>{l}</button>
          ))}
          <span class="spacer" />
          <BulkBar count={sel.length} onClear={() => setPicked(new Set())}>
            <Button size="sm" variant="success" icon={UserCheck} disabled={!selPending.length || !!busy} loading={busy === 'bulk'} onClick={bulkApprove}>Approve{selPending.length ? ` (${selPending.length})` : ''}</Button>
            <Button size="sm" variant="danger" icon={Trash2} disabled={!!busy} onClick={bulkRemove}>Remove</Button>
          </BulkBar>
        </div>
        <DataTable
          rows={rows}
          rowKey={(u) => u.id}
          selectable
          selected={picked}
          onSelect={setPicked}
          canSelect={(u) => u.id !== me.id}
          initialSort={{ key: 'username', dir: 1 }}
          columns={[
            {
              key: 'username',
              label: 'User',
              render: (u) => (
                <span class="row" style={{ flexWrap: 'nowrap' }}>
                  <span class="avatar">{u.avatarUrl ? <img src={u.avatarUrl} alt="" /> : u.username.slice(0, 2).toUpperCase()}</span>
                  <span class="name-cell">
                    {u.username} {u.id === me.id && <Badge plain color="blue">you</Badge>}
                    <small>{u.email || (u.provider === 'google' ? 'Google account' : 'No email')}</small>
                  </span>
                </span>
              ),
            },
            { key: 'role', label: 'Role', render: (u) => (u.role === 'admin' ? <Badge color="blue" plain><Shield size={11} /> Admin</Badge> : <Badge plain>User</Badge>) },
            { key: 'state', label: 'Status', render: (u) => <span class="row" style={{ gap: 6, flexWrap: 'nowrap' }}><Badge color={STATE_BADGE[u.state][0]}>{STATE_BADGE[u.state][1]}</Badge>{u.totpEnabled && <span title="Two-factor authentication enabled" class="row" style={{ color: 'var(--success)' }}><ShieldCheck size={15} /></span>}</span> },
            { key: 'expiresAt', label: 'Expires', sort: (u) => u.expiresAt || '9999', render: (u) => (u.expiresAt ? <span class="small">{formatDate(u.expiresAt, false)}<span class="muted" style={{ display: 'block' }}>{timeAgo(u.expiresAt)}</span></span> : <span class="muted small">No expiry</span>) },
            { key: 'lastLoginAt', label: 'Last sign-in', sort: (u) => u.lastLoginAt || '', render: (u) => <span class="small text-2">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'never'}</span> },
            {
              key: 'actions',
              label: '',
              class: 'actions',
              sort: false,
              render: (u) => (
                <span class="row" style={{ gap: 2, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                  {u.state === 'pending' && <Button size="sm" variant="success" icon={UserCheck} loading={busy === `a-${u.id}`} onClick={() => approve(u)}>Approve</Button>}
                  {u.role !== 'admin' && <IconButton size="sm" variant="primary" icon={CalendarPlus} title="Renew / set expiry" onClick={() => setModal({ type: 'renew', user: u })} />}
                  <IconButton size="sm" icon={Pencil} title="Edit" onClick={() => setModal({ type: 'user', user: u })} />
                  <IconButton size="sm" icon={KeyRound} title="Reset password" onClick={() => setModal({ type: 'password', user: u })} />
                  <IconButton size="sm" icon={ShieldOff} title="Reset 2FA" disabled={!u.totpEnabled} loading={busy === `t-${u.id}`} onClick={() => reset2fa(u)} />
                  <IconButton size="sm" variant="danger" icon={Trash2} title="Remove user" disabled={u.id === me.id} loading={busy === `d-${u.id}`} onClick={() => remove(u)} />
                </span>
              ),
            },
          ]}
          empty={<Empty icon={Users} title={users.loading ? 'Loading users...' : 'No users match'} />}
        />
      </Card>
      {modal && modal.type === 'user' && <UserModal user={modal.user} onClose={() => setModal(null)} onDone={done} />}
      {modal && modal.type === 'password' && <PasswordModal user={modal.user} onClose={() => setModal(null)} />}
      {modal && modal.type === 'renew' && <RenewModal user={modal.user} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}

export function AdminLicenses() {
  const lic = useApi('/api/admin/licenses');
  const [f, setF] = useState({ preset: '30', days: '30', lifetime: false, count: '1', note: '' });
  const [fresh, setFresh] = useState([]);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(new Set());
  const [busy, run] = useAction();
  useRefresh(() => lic.reload(true));
  const days = f.preset === 'custom' ? Number(f.days) : Number(f.preset);
  const generate = () =>
    run('gen', async () => {
      const r = await api.post('/api/admin/licenses', { days, lifetime: f.lifetime, count: Number(f.count), note: f.note });
      setFresh(r.licenses);
      lic.reload(true);
    }, 'License keys generated');
  const revoke = async (l) => {
    if (!(await confirmDialog({ title: 'Revoke license key?', message: `Key ending in ${l.keyHint} can no longer be redeemed.`, danger: true, confirmText: 'Revoke', confirmIcon: Ban }))) return;
    run(l.id, async () => { await api.del(`/api/admin/licenses/${l.id}`); lic.reload(true); }, 'License revoked');
  };
  const list = ((lic.data && lic.data.licenses) || []).filter((l) => !q || (l.key || '').includes(q.toUpperCase()) || l.note.toLowerCase().includes(q.toLowerCase()) || (l.redeemedByName || '').includes(q));
  const sel = list.filter((l) => picked.has(l.id) && !l.redeemedAt && !l.revoked);
  const bulkRevoke = async () => {
    if (!(await confirmDialog({ title: `Revoke ${sel.length} license key(s)?`, message: `Keys ending in ${sel.map((l) => l.keyHint).join(', ')} can no longer be redeemed.`, danger: true, confirmText: 'Revoke keys', confirmIcon: Ban }))) return;
    await run('bulk', async () => {
      await runBulk(sel, (l) => api.del(`/api/admin/licenses/${l.id}`), { done: 'License keys revoked', name: (l) => l.keyHint });
      setPicked(new Set());
      lic.reload(true);
    });
  };
  const status = (l) => (l.revoked ? ['red', 'Revoked'] : l.redeemedAt ? ['blue', 'Redeemed'] : ['green', 'Available']);
  return (
    <div class="page">
      <PageHead crumbs={[{ label: 'Administration' }]} title="License keys" />
      <Card title="Generate license keys" icon={Sparkles}>
        <div class="row-end">
          <Field label="Duration" style={{ width: 180 }}>
            <Select icon={Timer} value={f.preset} onChange={(v) => setF({ ...f, preset: v })} options={[['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['180', '180 days'], ['365', '1 year'], ['custom', 'Custom']].map(([value, label]) => ({ value, label }))} disabled={f.lifetime} />
          </Field>
          {f.preset === 'custom' && !f.lifetime && (
            <Field label="Days" style={{ width: 120 }}>
              <Input icon={Hash} type="number" min="1" value={f.days} onInput={(v) => setF({ ...f, days: v })} />
            </Field>
          )}
          <Field label="Number of keys" style={{ width: 140 }}>
            <Input icon={Hash} type="number" min="1" max="100" value={f.count} onInput={(v) => setF({ ...f, count: v })} />
          </Field>
          <Field label="Note (optional)" style={{ flex: 1, minWidth: 200 }}>
            <Input icon={StickyNote} value={f.note} onInput={(v) => setF({ ...f, note: v })} placeholder="Customer or purpose" />
          </Field>
          <div class="field" style={{ justifyContent: 'flex-end', height: 52 }}>
            <Switch checked={f.lifetime} onChange={(v) => setF({ ...f, lifetime: v })} label="Lifetime" />
          </div>
          <Button variant="primary" icon={Sparkles} loading={busy === 'gen'} onClick={generate}>Generate</Button>
        </div>
        {fresh.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <Alert type="success">
              <div class="row" style={{ justifyContent: 'space-between' }}>
                <b>{fresh.length} new key(s) - {fresh[0].lifetime ? 'lifetime' : `${fresh[0].days} days`}</b>
                <Button size="sm" icon={Copy} onClick={() => copyText(fresh.map((l) => l.key).join('\n')).then(() => toast.success('Keys copied'))}>Copy all</Button>
              </div>
              <div class="codes" style={{ marginTop: 8 }}>{fresh.map((l) => <span key={l.id}>{l.key}</span>)}</div>
            </Alert>
          </div>
        )}
      </Card>
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 300 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Search keys, notes or users" />
          </div>
          <span class="small text-2">{((lic.data && lic.data.licenses) || []).filter((l) => !l.redeemedAt && !l.revoked).length} available</span>
          <span class="spacer" />
          <BulkBar count={sel.length} onClear={() => setPicked(new Set())}>
            <Button size="sm" icon={Copy} disabled={!sel.some((l) => l.key)} onClick={() => copyText(sel.filter((l) => l.key).map((l) => l.key).join('\n')).then(() => toast.success('Keys copied'))}>Copy</Button>
            <Button size="sm" variant="danger" icon={Ban} loading={busy === 'bulk'} onClick={bulkRevoke}>Revoke</Button>
          </BulkBar>
        </div>
        <DataTable
          rows={list}
          rowKey={(l) => l.id}
          selectable
          selected={picked}
          onSelect={setPicked}
          canSelect={(l) => !l.redeemedAt && !l.revoked}
          initialSort={{ key: 'createdAt', dir: -1 }}
          columns={[
            { key: 'key', label: 'Key', sort: (l) => l.key || l.keyHint, render: (l) => <span class="mono small">{l.key || `DE-*****-*****-*****-${l.keyHint}`}</span> },
            { key: 'days', label: 'Duration', sort: (l) => (l.lifetime ? 1e9 : l.days), render: (l) => (l.lifetime ? <Badge plain color="blue"><InfinityIcon size={11} /> Lifetime</Badge> : `${l.days} days`) },
            { key: 'status', label: 'Status', sort: (l) => status(l)[1], render: (l) => <Badge color={status(l)[0]}>{status(l)[1]}</Badge> },
            { key: 'redeemedByName', label: 'Redeemed by', render: (l) => (l.redeemedByName ? <span class="small">{l.redeemedByName}<span class="muted"> · {timeAgo(l.redeemedAt)}</span></span> : <span class="muted small">-</span>) },
            { key: 'note', label: 'Note', render: (l) => <span class="small text-2">{l.note || '-'}</span> },
            { key: 'createdAt', label: 'Created', class: 'num', render: (l) => <span class="small text-2" title={`by ${l.createdBy}`}>{timeAgo(l.createdAt)}</span> },
            {
              key: 'actions',
              label: '',
              class: 'actions',
              sort: false,
              render: (l) => (
                <span class="row" style={{ gap: 2, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                  <IconButton size="sm" variant="primary" icon={Copy} title="Copy key" disabled={!l.key} onClick={() => copyText(l.key).then(() => toast.success('Key copied'))} />
                  <IconButton size="sm" variant="danger" icon={Ban} title="Revoke" disabled={!!l.redeemedAt || l.revoked} loading={busy === l.id} onClick={() => revoke(l)} />
                </span>
              ),
            },
          ]}
          empty={<Empty icon={Ticket} title={lic.loading ? 'Loading...' : 'No license keys yet'}>Generate keys above and share them with users whose accounts expire.</Empty>}
        />
      </Card>
    </div>
  );
}

export function AdminSettings() {
  const s = useApi('/api/admin/settings');
  const docker = useApi('/api/docker/status');
  const [f, setF] = useState(null);
  const [busy, run] = useAction();
  useEffect(() => {
    if (!s.data || f) return;
    const x = s.data.settings;
    setF({ landingEnabled: x.landingEnabled, registrationEnabled: x.registrationEnabled, require2fa: x.require2fa, newUserTrialDays: String(x.newUserTrialDays), tunnelNetwork: x.tunnelNetwork, localEnvName: x.localEnvName || 'Local', clientId: x.google.clientId, clientSecret: '' });
  }, [s.data]);
  if (!f) return <div class="page"><Card><Empty icon={Settings} title={s.error ? s.error.message : 'Loading settings...'} /></Card></div>;
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const save = () =>
    run('save', async () => {
      const r = await api.put('/api/admin/settings', {
        landingEnabled: f.landingEnabled,
        registrationEnabled: f.registrationEnabled,
        require2fa: f.require2fa,
        newUserTrialDays: Number(f.newUserTrialDays) || 0,
        tunnelNetwork: f.tunnelNetwork,
        localEnvName: f.localEnvName,
        google: { clientId: f.clientId, ...(f.clientSecret ? { clientSecret: f.clientSecret } : {}) },
      });
      s.setData((d) => ({ ...d, settings: r.settings }));
      set({ clientSecret: '' });
      const st = await api.get('/api/auth/state');
      appStore.set({ authState: st });
      loadEnvironments();
    }, 'Settings saved');
  const clearGoogle = async () => {
    if (!(await confirmDialog({ title: 'Remove Google sign-in?', message: 'The client ID and secret are deleted. Users who only sign in with Google will need a password.', danger: true, confirmText: 'Remove', confirmIcon: Eraser }))) return;
    run('clear', async () => {
      const r = await api.put('/api/admin/settings', { google: { clear: true } });
      s.setData((d) => ({ ...d, settings: r.settings }));
      set({ clientId: '', clientSecret: '' });
      appStore.set({ authState: await api.get('/api/auth/state') });
    }, 'Google sign-in removed');
  };
  const g = s.data.settings.google;
  return (
    <div class="page">
      <PageHead crumbs={[{ label: 'Administration' }]} title="Settings" actions={<Button variant="success" icon={Save} loading={busy === 'save'} onClick={save}>Save settings</Button>} />
      <div class="grid grid-2" style={{ alignItems: 'start' }}>
        <Card title="General" icon={Settings}>
          <div class="stack-v" style={{ gap: 16 }}>
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <span><span class="row" style={{ gap: 6, fontWeight: 600 }}><LayoutTemplate size={15} /> Landing page</span><span class="small muted">Show the public landing page at the site root. When off, visitors go straight to sign-in.</span></span>
              <Switch checked={f.landingEnabled} onChange={(v) => set({ landingEnabled: v })} />
            </div>
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <span><span class="row" style={{ gap: 6, fontWeight: 600 }}><UserRoundPlus size={15} /> Open registration</span><span class="small muted">Allow people to register. New accounts still need your approval.</span></span>
              <Switch checked={f.registrationEnabled} onChange={(v) => set({ registrationEnabled: v })} />
            </div>
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <span><span class="row" style={{ gap: 6, fontWeight: 600 }}><Shield size={15} /> Require two-factor authentication</span><span class="small muted">Users without an authenticator app are locked until they set one up.</span></span>
              <Switch checked={f.require2fa} onChange={(v) => set({ require2fa: v })} />
            </div>
            <Field label="Trial period for new users (days)" help="0 = no automatic expiry. Expired users can redeem a license key.">
              <Input icon={Timer} type="number" min="0" value={f.newUserTrialDays} onInput={(v) => set({ newUserTrialDays: v })} />
            </Field>
          </div>
        </Card>
        <Card title="Google sign-in (SSO)" icon={GoogleIcon} actions={g.clientId ? <Badge color="green">Configured</Badge> : <Badge>Not configured</Badge>}>
          <div class="stack-v">
            <Field label="Client ID">
              <Input icon={Globe} value={f.clientId} onInput={(v) => set({ clientId: v.trim() })} placeholder="1234567890-abc.apps.googleusercontent.com" />
            </Field>
            <Field label="Client secret" help={g.clientSecretSet ? 'A secret is saved. Leave blank to keep it.' : 'Stored encrypted; never shown again.'}>
              <PasswordInput icon={Lock} value={f.clientSecret} onInput={(v) => set({ clientSecret: v.trim() })} placeholder={g.clientSecretSet ? 'Saved' : 'GOCSPX-...'} />
            </Field>
            <Field label="Authorized redirect URI" help="Add this URI to the OAuth client in Google Cloud Console (APIs & Services > Credentials).">
              <Input icon={Globe} value={s.data.googleRedirectUri} readOnly end={<IconButton size="sm" icon={Copy} title="Copy" onClick={() => copyText(s.data.googleRedirectUri).then(() => toast.success('Redirect URI copied'))} />} />
            </Field>
            {g.clientId && (
              <div class="row" style={{ justifyContent: 'flex-end' }}>
                <Button variant="danger" icon={Eraser} loading={busy === 'clear'} onClick={clearGoogle}>Remove Google sign-in</Button>
              </div>
            )}
          </div>
        </Card>
        <Card title="Docker" icon={Server}>
          <div class="stack-v">
            <Field label="Local environment name" help="Shown in the environment switcher for the engine this server runs on.">
              <Input icon={Server} value={f.localEnvName} onInput={(v) => set({ localEnvName: v })} />
            </Field>
            <Field label="Tunnel network" help="External Docker network shared by cloudflared and published services.">
              <Input icon={Network} value={f.tunnelNetwork} onInput={(v) => set({ tunnelNetwork: v.trim() })} />
            </Field>
            <dl class="kv">
              <dt>Engine endpoint</dt>
              <dd class="mono small">{docker.data ? docker.data.host : '-'}</dd>
              <dt>Engine status</dt>
              <dd>{docker.data ? (docker.data.reachable ? <Badge color="green">Connected · {docker.data.version}</Badge> : <Badge color="red">Unreachable</Badge>) : '-'}</dd>
            </dl>
          </div>
        </Card>
        <Card title="About" icon={CircleCheck}>
          <dl class="kv">
            <dt>Version</dt>
            <dd>v{__APP_VERSION__}</dd>
            <dt>Build</dt>
            <dd class="mono small">{__BUILD_ID__}</dd>
            <dt>Built</dt>
            <dd>{formatDate(__BUILD_TIME__)}</dd>
          </dl>
        </Card>
      </div>
    </div>
  );
}

export function AdminActivity() {
  const audit = useApi('/api/admin/audit', { interval: 15000 });
  const [q, setQ] = useState('');
  useRefresh(() => audit.reload(true));
  const rows = ((audit.data && audit.data.entries) || []).map((e, i) => ({ ...e, i })).filter((e) => !q || `${e.actor} ${e.action} ${e.detail}`.toLowerCase().includes(q.toLowerCase()));
  const color = (a) => (/failed|removed|revoked|deleted|disabled|reset/.test(a) ? 'red' : /created|register|approved|deployed|enabled|connected|generated|redeemed/.test(a) ? 'green' : /login/.test(a) ? 'blue' : '');
  return (
    <div class="page">
      <PageHead crumbs={[{ label: 'Administration' }]} title="Activity" />
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 320 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Filter by user, action or detail" />
          </div>
          <span class="small text-2">Last {rows.length} events</span>
        </div>
        <DataTable
          rows={rows}
          rowKey={(e) => e.i}
          columns={[
            { key: 'at', label: 'Time', sort: (e) => e.at, render: (e) => <span class="small" title={formatDate(e.at)}>{timeAgo(e.at)}</span> },
            { key: 'actor', label: 'User', render: (e) => <span class="row small" style={{ gap: 4 }}><User size={13} />{e.actor}</span> },
            { key: 'action', label: 'Action', render: (e) => <Badge color={color(e.action)} plain>{e.action}</Badge> },
            { key: 'detail', label: 'Detail', sort: false, render: (e) => <span class="small text-2 mono">{e.detail}</span> },
          ]}
          empty={<Empty icon={History} title="No activity yet" />}
        />
      </Card>
    </div>
  );
}
