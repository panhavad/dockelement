import { useState } from 'preact/hooks';
import { Network, CirclePlus, Trash2, RefreshCw, Tag, Route, Hash, Cable, Lock } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, toast, runBulk } from '../state.js';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, Modal, Field, Input, Select, Switch, confirmDialog, BulkBar } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { shortId, timeAgo } from '../util.js';

const BUILTIN = ['bridge', 'host', 'none'];

function CreateModal({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', driver: 'bridge', subnet: '', gateway: '', internal: false, attachable: true });
  const [busy, setBusy] = useState(false);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const submit = async () => {
    setBusy(true);
    try {
      await api.post('/api/docker/networks/create', {
        Name: f.name,
        Driver: f.driver,
        Internal: f.internal,
        Attachable: f.attachable,
        Labels: { 'dockelement.managed': 'true' },
        ...(f.subnet ? { IPAM: { Config: [{ Subnet: f.subnet, ...(f.gateway ? { Gateway: f.gateway } : {}) }] } } : {}),
      });
      toast.success(`Network ${f.name} created`);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Create network" icon={Network} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" icon={CirclePlus} loading={busy} disabled={!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(f.name)} onClick={submit}>Create</Button></>}>
      <div class="grid grid-2">
        <Field label="Name">
          <Input icon={Tag} value={f.name} onInput={(v) => set({ name: v.trim() })} placeholder="tunnel_net" autoFocus />
        </Field>
        <Field label="Driver">
          <Select icon={Cable} value={f.driver} onChange={(v) => set({ driver: v })} options={['bridge', 'overlay', 'macvlan', 'ipvlan'].map((d) => ({ value: d, label: d }))} />
        </Field>
        <Field label="Subnet (optional)">
          <Input icon={Route} value={f.subnet} onInput={(v) => set({ subnet: v.trim() })} placeholder="172.30.0.0/16" />
        </Field>
        <Field label="Gateway (optional)">
          <Input icon={Hash} value={f.gateway} onInput={(v) => set({ gateway: v.trim() })} placeholder="172.30.0.1" />
        </Field>
      </div>
      <div class="row">
        <Switch checked={f.internal} onChange={(v) => set({ internal: v })} label="Internal (no outbound access)" />
        <Switch checked={f.attachable} onChange={(v) => set({ attachable: v })} label="Attachable" />
      </div>
    </Modal>
  );
}

export function Networks() {
  const nets = useApi('/api/docker/networks', { interval: 15000 });
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, run] = useAction();
  const [selected, setSelected] = useState(new Set());
  useRefresh(() => nets.reload(true));
  const picked = (nets.data || []).filter((n) => selected.has(n.Id) && !BUILTIN.includes(n.Name));
  const bulkRemove = async () => {
    if (!(await confirmDialog({ title: `Remove ${picked.length} network(s)?`, message: `${picked.map((n) => n.Name).join(', ')}. Networks with connected containers cannot be removed.`, danger: true, confirmText: 'Remove', confirmIcon: Trash2 }))) return;
    await run('bulk', () => runBulk(picked, (n) => api.del(`/api/docker/networks/${n.Id}`), { done: 'Networks removed', name: (n) => n.Name }));
    setSelected(new Set());
    nets.reload(true);
  };
  const rows = (nets.data || []).filter((n) => !q || n.Name.toLowerCase().includes(q.toLowerCase()));
  const remove = async (n) => {
    if (!(await confirmDialog({ title: `Remove network ${n.Name}?`, message: 'Networks with connected containers cannot be removed.', danger: true, confirmText: 'Remove', confirmIcon: Trash2 }))) return;
    await run(n.Id, async () => {
      await api.del(`/api/docker/networks/${n.Id}`);
      nets.reload(true);
    }, 'Network removed');
  };
  return (
    <div class="page">
      <PageHead icon={Network} title="Networks" actions={<Button variant="primary" icon={CirclePlus} onClick={() => setOpen(true)}>Create network</Button>} />
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 300 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Search networks" />
          </div>
          <span class="spacer" />
          <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
            <Button size="sm" variant="danger" icon={Trash2} loading={busy === 'bulk'} onClick={bulkRemove}>Remove</Button>
          </BulkBar>
          <IconButton icon={RefreshCw} title="Refresh" onClick={() => nets.reload()} />
        </div>
        <DataTable
          rows={rows}
          rowKey={(n) => n.Id}
          selectable
          selected={selected}
          onSelect={setSelected}
          canSelect={(n) => !BUILTIN.includes(n.Name)}
          initialSort={{ key: 'Name', dir: 1 }}
          columns={[
            { key: 'Name', label: 'Name', render: (n) => <span class="name-cell">{n.Name}<small class="mono">{shortId(n.Id)}</small></span> },
            { key: 'Driver', label: 'Driver', render: (n) => <span class="row" style={{ gap: 4 }}>{n.Driver}{n.Internal && <Badge plain><Lock size={11} /> internal</Badge>}</span> },
            { key: 'stack', label: 'Stack', sort: (n) => (n.Labels || {})['com.docker.compose.project'] || '', render: (n) => (n.Labels || {})['com.docker.compose.project'] || <span class="muted">-</span> },
            { key: 'subnet', label: 'Subnet', sort: (n) => ((n.IPAM && n.IPAM.Config) || [])[0]?.Subnet || '', render: (n) => <span class="mono small">{(((n.IPAM && n.IPAM.Config) || [])[0] || {}).Subnet || '-'}</span> },
            { key: 'gateway', label: 'Gateway', sort: false, render: (n) => <span class="mono small">{(((n.IPAM && n.IPAM.Config) || [])[0] || {}).Gateway || '-'}</span> },
            { key: 'containers', label: 'Containers', class: 'num', sort: (n) => Object.keys(n.Containers || {}).length, render: (n) => Object.keys(n.Containers || {}).length || <span class="muted">0</span> },
            { key: 'Created', label: 'Created', class: 'num', render: (n) => <span class="small text-2">{timeAgo(n.Created)}</span> },
            {
              key: 'actions',
              label: '',
              class: 'actions',
              sort: false,
              render: (n) => (BUILTIN.includes(n.Name) ? <Badge plain>system</Badge> : <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" loading={busy === n.Id} onClick={() => remove(n)} />),
            },
          ]}
          empty={<Empty icon={Network} title={nets.loading ? 'Loading networks...' : 'No networks'} />}
        />
      </Card>
      {open && <CreateModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); nets.reload(true); }} />}
    </div>
  );
}
