import { useState } from 'preact/hooks';
import { Package, CloudDownload, Trash2, Eraser, RefreshCw, Box } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, toast, runBulk } from '../state.js';
import { Card, Badge, Button, IconButton, DataTable, SearchInput, Empty, Modal, Field, Input, confirmDialog, BulkBar } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { formatBytes, timeAgo, shortId } from '../util.js';

function PullModal({ onClose, onDone }) {
  const [image, setImage] = useState('');
  const [job, setJob] = useState(null);
  const start = async () => {
    try {
      const { jobId } = await api.post('/api/docker/images/pull', { image });
      const poll = async () => {
        const j = await api.get(`/api/jobs/${jobId}`);
        setJob(j);
        if (j.status === 'running') setTimeout(poll, 1000);
        else if (j.status === 'done') {
          toast.success(`Pulled ${image}`);
          onDone();
        }
      };
      poll();
    } catch (err) {
      toast.error(err.message);
    }
  };
  return (
    <Modal
      title="Pull image"
      icon={CloudDownload}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button variant="primary" icon={CloudDownload} loading={job && job.status === 'running'} disabled={!image} onClick={start}>Pull</Button>
        </>
      }
    >
      <Field label="Image reference" help="For example nginx:alpine or ghcr.io/org/app:1.2.3">
        <Input icon={Box} value={image} onInput={(v) => setImage(v.trim())} placeholder="nginx:alpine" autoFocus onKeyDown={(e) => e.key === 'Enter' && image && start()} />
      </Field>
      {job && (
        <div class="console" style={{ minHeight: 80 }}>
          {job.log.map((l, i) => <div key={i}>{l}</div>)}
          {job.error && <div class="err">{job.error}</div>}
        </div>
      )}
    </Modal>
  );
}

/** Pulls an image through a background job and resolves when it finished. */
async function pullAndWait(image) {
  const { jobId } = await api.post('/api/docker/images/pull', { image });
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const j = await api.get(`/api/jobs/${jobId}`);
    if (j.status === 'done') return;
    if (j.status !== 'running') throw new Error(j.error || 'pull failed');
  }
}

export function Images() {
  const [selected, setSelected] = useState(new Set());
  const images = useApi('/api/docker/images/json', { interval: 15000 });
  const [q, setQ] = useState('');
  const [pullOpen, setPullOpen] = useState(false);
  const [busy, run] = useAction();
  useRefresh(() => images.reload(true));
  const rows = (images.data || []).filter((i) => !q || (i.RepoTags || []).join(' ').toLowerCase().includes(q.toLowerCase()) || i.Id.includes(q));
  const remove = async (img) => {
    const ok = await confirmDialog({ title: 'Remove image?', message: `${(img.RepoTags || [])[0] || shortId(img.Id)} will be deleted from the host.`, danger: true, confirmText: 'Remove', confirmIcon: Trash2, checkbox: 'Force removal (untag even if used)' });
    if (!ok) return;
    await run(img.Id, async () => {
      await api.del(`/api/docker/images/${encodeURIComponent(img.Id)}${ok.checked ? '?force=true' : ''}`);
      images.reload(true);
    }, 'Image removed');
  };
  const prune = async () => {
    if (!(await confirmDialog({ title: 'Prune dangling images?', message: 'Removes all untagged images that are not used by any container.', confirmText: 'Prune', confirmIcon: Eraser }))) return;
    await run('prune', async () => {
      const r = await api.post('/api/docker/images/prune');
      toast.success(`Reclaimed ${formatBytes(r.SpaceReclaimed || 0)}`);
      images.reload(true);
    });
  };
  const total = (images.data || []).reduce((a, i) => a + (i.Size || 0), 0);
  const picked = (images.data || []).filter((i) => selected.has(i.Id));
  const label = (i) => (i.RepoTags || [])[0] || shortId(i.Id);
  const bulkRemove = async () => {
    const ok = await confirmDialog({ title: `Remove ${picked.length} image(s)?`, message: picked.map(label).join(', '), danger: true, confirmText: 'Remove', confirmIcon: Trash2, checkbox: 'Force removal (untag even if used)' });
    if (!ok) return;
    await run('bulk', () => runBulk(picked, (i) => api.del(`/api/docker/images/${encodeURIComponent(i.Id)}${ok.checked ? '?force=true' : ''}`), { done: 'Images removed', name: label }));
    setSelected(new Set());
    images.reload(true);
  };
  const bulkPull = async () => {
    const tags = [...new Set(picked.flatMap((i) => (i.RepoTags || []).filter((t) => t !== '<none>:<none>')))];
    if (!tags.length) return toast.error('The selected images have no tags to pull.');
    await run('bulk', () => runBulk(tags, pullAndWait, { done: 'Images updated' }));
    setSelected(new Set());
    images.reload(true);
  };
  return (
    <div class="page">
      <PageHead
        icon={Package}
        title="Images"
        actions={
          <>
            <Button icon={Eraser} loading={busy === 'prune'} onClick={prune}>Prune unused</Button>
            <Button variant="primary" icon={CloudDownload} onClick={() => setPullOpen(true)}>Pull image</Button>
          </>
        }
      />
      <Card noBody>
        <div class="toolbar">
          <div style={{ width: 300 }}>
            <SearchInput value={q} onInput={setQ} placeholder="Search tags or ID" />
          </div>
          <span class="small text-2">{(images.data || []).length} images · {formatBytes(total)}</span>
          <span class="spacer" />
          <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
            <Button size="sm" icon={CloudDownload} loading={busy === 'bulk'} onClick={bulkPull}>Pull latest</Button>
            <Button size="sm" variant="danger" icon={Trash2} disabled={!!busy} onClick={bulkRemove}>Remove</Button>
          </BulkBar>
          <IconButton icon={RefreshCw} title="Refresh" onClick={() => images.reload()} />
        </div>
        <DataTable
          rows={rows}
          rowKey={(i) => i.Id}
          selectable
          selected={selected}
          onSelect={setSelected}
          initialSort={{ key: 'tag', dir: 1 }}
          columns={[
            { key: 'tag', label: 'Tags', sort: (i) => (i.RepoTags || [])[0] || '~', render: (i) => <span class="name-cell">{(i.RepoTags || []).length ? i.RepoTags.join(', ') : <span class="muted">&lt;none&gt;</span>}<small class="mono">{shortId(i.Id)}</small></span> },
            { key: 'Containers', label: 'Usage', sort: (i) => i.Containers || 0, render: (i) => (i.Containers > 0 ? <Badge color="green">In use ({i.Containers})</Badge> : <Badge>Unused</Badge>) },
            { key: 'Size', label: 'Size', class: 'num', render: (i) => formatBytes(i.Size) },
            { key: 'Created', label: 'Created', class: 'num', render: (i) => <span class="small text-2">{timeAgo(i.Created)}</span> },
            { key: 'actions', label: '', class: 'actions', sort: false, render: (i) => <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" loading={busy === i.Id} onClick={() => remove(i)} /> },
          ]}
          empty={<Empty icon={Package} title={images.loading ? 'Loading images...' : 'No images'} />}
        />
      </Card>
      {pullOpen && <PullModal onClose={() => setPullOpen(false)} onDone={() => images.reload(true)} />}
    </div>
  );
}
