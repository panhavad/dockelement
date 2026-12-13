import { useState } from 'preact/hooks';
import { HardDrive, CirclePlus, Trash2, RefreshCw, Tag, Eraser, Cable } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, toast, runBulk } from '../state.js';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, Modal, Field, Input, Select, confirmDialog, BulkBar } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { timeAgo, formatBytes } from '../util.js';

export function Volumes() {
  const vols = useApi('/api/docker/volumes', { interval: 15000 });
  const containers = useApi('/api/docker/containers/json?all=1', { interval: 15000 });
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', driver: 'local' });
  const [busy, run] = useAction();
  const [selected, setSelected] = useState(new Set());
  useRefresh(() => vols.reload(true));
  const picked = ((vols.data && vols.data.Volumes) || []).filter((v) => selected.has(v.Name));
  const bulkRemove = async () => {
    if (!(await confirmDialog({ title: `Remove ${picked.length} volume(s)?`, message: `${picked.map((v) => v.Name).join(', ')}. All data stored in them is permanently deleted; volumes in use cannot be removed.`, danger: true, confirmText: 'Remove', confirmIcon: Trash2 }))) return;
    await run('bulk', () => runBulk(picked, (v) => api.del(`/api/docker/volumes/${encodeURIComponent(v.Name)}`), { done: 'Volumes removed', name: (v) => v.Name }));
    setSelected(new Set());
    vols.reload(true);
  };
  const used = (name) => (containers.data || []).filter((c) => (c.Mounts || []).some((m) => m.Name === name));
  const rows = ((vols.data && vols.data.Volumes) || []).filter((v) => !q || v.Name.toLowerCase().includes(q.toLowerCase()));
  const remove = async (v) => {
    if (!(await confirmDialog({ title: `Remove volume ${v.Name}?`, message: 'All data stored in this volume will be permanently deleted.', danger: true, confirmText: 'Remove', confirmIcon: Trash2 }))) return;
    await run(v.Name, async () => {
      await api.del(`/api/docker/volumes/${encodeURIComponent(v.Name)}`);
      vols.reload(true);
    }, 'Volume removed');
  };
  const create = () =>
    run('create', async () => {
      await api.post('/api/docker/volumes/create', { Name: f.name, Driver: f.driver, Labels: { 'dockelement.managed': 'true' } });
      setOpen(false);
      setF({ name: '', driver: 'local' });
      vols.reload(true);
    }, 'Volume created');
  const prune = async () => {
    if (!(await confirmDialog({ title: 'Prune unused volumes?', message: 'Removes all anonymous volumes not used by a container. This deletes data.', danger: true, confirmText: 'Prune', confirmIcon: Eraser }))) return;
    await run('prune', async () => {
      const r = await api.post('/api/docker/volumes/prune');
      toast.success(`Removed ${(r.VolumesDeleted || []).length} volume(s), reclaimed ${formatBytes(r.SpaceReclaimed || 0)}`);
      vols.reload(true);
    });
  };
  return (
    <div class="page">
      <PageHead
        icon={HardDrive}
        title="Volumes"
        actions={
          <>
            <Button icon={Eraser} loading={busy === 'prune'} onClick={prune}>Prune unused</Button>
            <Button variant="primary" icon={CirclePlus} onClick={() => setOpen(true)}>Create volume</Button>
          </>
        }
      />
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 300 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Search volumes" />
          </div>
          <span class="spacer" />
          <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
            <Button size="sm" variant="danger" icon={Trash2} loading={busy === 'bulk'} onClick={bulkRemove}>Remove</Button>
          </BulkBar>
          <IconButton icon={RefreshCw} title="Refresh" onClick={() => vols.reload()} />
        </div>
        <DataTable
          rows={rows}
          rowKey={(v) => v.Name}
          selectable
          selected={selected}
          onSelect={setSelected}
          initialSort={{ key: 'Name', dir: 1 }}
          columns={[
            { key: 'Name', label: 'Name', render: (v) => <span class="name-cell mono" style={{ fontSize: 12.5 }}>{v.Name}</span> },
            { key: 'stack', label: 'Stack', sort: (v) => (v.Labels || {})['com.docker.compose.project'] || '', render: (v) => (v.Labels || {})['com.docker.compose.project'] || <span class="muted">-</span> },
            { key: 'usage', label: 'Usage', sort: (v) => used(v.Name).length, render: (v) => (used(v.Name).length ? <Badge color="green">In use ({used(v.Name).length})</Badge> : <Badge>Unused</Badge>) },
            { key: 'Driver', label: 'Driver' },
            { key: 'Mountpoint', label: 'Mount point', sort: false, render: (v) => <span class="mono small text-2">{v.Mountpoint}</span> },
            { key: 'CreatedAt', label: 'Created', class: 'num', render: (v) => <span class="small text-2">{timeAgo(v.CreatedAt)}</span> },
            { key: 'actions', label: '', class: 'actions', sort: false, render: (v) => <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" loading={busy === v.Name} onClick={() => remove(v)} /> },
          ]}
          empty={<Empty icon={HardDrive} title={vols.loading ? 'Loading volumes...' : 'No volumes'} />}
        />
      </Card>
      {open && (
        <Modal title="Create volume" icon={HardDrive} onClose={() => setOpen(false)} footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" icon={CirclePlus} loading={busy === 'create'} disabled={!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(f.name)} onClick={create}>Create</Button></>}>
          <Field label="Name">
            <Input icon={Tag} value={f.name} onInput={(v) => setF({ ...f, name: v.trim() })} placeholder="app-data" autoFocus />
          </Field>
          <Field label="Driver">
            <Select icon={Cable} value={f.driver} onChange={(v) => setF({ ...f, driver: v })} options={[{ value: 'local', label: 'local' }]} />
          </Field>
        </Modal>
      )}
    </div>
  );
}
