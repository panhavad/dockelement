import { useMemo, useState } from 'preact/hooks';
import { User, KeyRound, Tag, Trash2, CirclePlus, Plug, Lock, Globe, GitBranch, Folder, FolderOpen, File, FileCode2, Rocket, RefreshCw, Info, FolderGit2 } from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, useApp } from '../state.js';
import { navigate } from '../router.jsx';
import { Card, Badge, Button, IconButton, Empty, Modal, Field, Input, PasswordInput, Select, SearchInput, Alert, GitHubIcon, confirmDialog, Spinner } from '../components/ui.jsx';
import { PageHead, useRefresh } from '../components/Page.jsx';
import { timeAgo } from '../util.js';

const COMPOSE_RE = /(^|\/)(docker-)?compose(\.[\w.-]+)?\.ya?ml$/i;

function ConnectModal({ onClose, onDone }) {
  const [f, setF] = useState({ username: '', token: '', label: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post('/api/github/accounts', f);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Connect a GitHub account"
      icon={GitHubIcon}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Plug} loading={busy} disabled={!f.username || !f.token} onClick={submit}>Connect</Button>
        </>
      }
    >
      {error && <Alert type="danger">{error}</Alert>}
      <Field label="GitHub username">
        <Input icon={User} value={f.username} onInput={(v) => setF({ ...f, username: v.trim() })} placeholder="octocat" autoFocus />
      </Field>
      <Field label="Personal access token" help="Classic token with the repo scope, or a fine-grained token with Contents: Read-only. Stored encrypted.">
        <PasswordInput icon={KeyRound} value={f.token} onInput={(v) => setF({ ...f, token: v.trim() })} placeholder="ghp_... or github_pat_..." />
      </Field>
      <Field label="Label (optional)">
        <Input icon={Tag} value={f.label} onInput={(v) => setF({ ...f, label: v })} placeholder="Work account" />
      </Field>
      <Alert icon={Info}>
        You can connect as many accounts as you need. Each stack remembers which account it uses, so private repositories keep deploying without extra credentials.
      </Alert>
    </Modal>
  );
}

function FileTree({ entries, selected, onSelect }) {
  const [open, setOpen] = useState(() => {
    const s = new Set();
    for (const e of entries) if (e.type === 'blob' && COMPOSE_RE.test(e.path)) e.path.split('/').slice(0, -1).reduce((acc, p) => { const n = acc ? `${acc}/${p}` : p; s.add(n); return n; }, '');
    return s;
  });
  const sorted = useMemo(() => [...entries].sort((a, b) => {
    const pa = a.path.split('/');
    const pb = b.path.split('/');
    for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
      if (pa[i] !== pb[i]) {
        const aDir = i < pa.length - 1 || a.type === 'tree';
        const bDir = i < pb.length - 1 || b.type === 'tree';
        if (aDir !== bDir) return aDir ? -1 : 1;
        return pa[i].localeCompare(pb[i]);
      }
    }
    return pa.length - pb.length;
  }), [entries]);
  const visible = sorted.filter((e) => {
    const parts = e.path.split('/');
    for (let i = 1; i < parts.length; i++) if (!open.has(parts.slice(0, i).join('/'))) return false;
    return true;
  });
  return (
    <div class="tree">
      {visible.map((e) => {
        const depth = e.path.split('/').length - 1;
        const name = e.path.split('/').pop();
        const isDir = e.type === 'tree';
        const isOpen = open.has(e.path);
        const compose = !isDir && COMPOSE_RE.test(e.path);
        return (
          <div
            key={e.path}
            class={`tree-row ${selected === e.path ? 'on' : ''}`}
            style={{ paddingLeft: 6 + depth * 16 }}
            onClick={() => {
              if (isDir) {
                const n = new Set(open);
                if (isOpen) n.delete(e.path);
                else n.add(e.path);
                setOpen(n);
              } else onSelect(e.path);
            }}
          >
            {isDir ? (isOpen ? <FolderOpen size={14} color="var(--warning)" /> : <Folder size={14} color="var(--warning)" />) : compose ? <FileCode2 size={14} color="var(--primary)" /> : <File size={14} class="muted" />}
            <span class="truncate">{name}</span>
            {compose && <Badge color="blue" plain>compose</Badge>}
          </div>
        );
      })}
    </div>
  );
}

export function Sources() {
  const { user } = useApp();
  const accounts = useApi('/api/github/accounts');
  const [connectOpen, setConnectOpen] = useState(false);
  const [accountId, setAccountId] = useState('');
  const [repo, setRepo] = useState(null);
  const [branch, setBranch] = useState('');
  const [filePath, setFilePath] = useState('');
  const [q, setQ] = useState('');
  const [busy, run] = useAction();
  useRefresh(() => accounts.reload(true));

  const list = (accounts.data && accounts.data.accounts) || [];
  const acc = accountId || (list[0] && list[0].id) || '';
  const repos = useApi(acc ? `/api/github/accounts/${acc}/repos` : null);
  const branches = useApi(acc && repo ? `/api/github/accounts/${acc}/repos/${repo.fullName}/branches` : null);
  const br = branch || (repo && repo.defaultBranch) || '';
  const tree = useApi(acc && repo && br ? `/api/github/accounts/${acc}/repos/${repo.fullName}/tree?ref=${encodeURIComponent(br)}` : null);
  const file = useApi(acc && repo && br && filePath ? `/api/github/accounts/${acc}/repos/${repo.fullName}/file?ref=${encodeURIComponent(br)}&path=${encodeURIComponent(filePath)}` : null);

  const remove = async (a) => {
    if (!(await confirmDialog({ title: `Disconnect ${a.login}?`, message: 'The token is deleted from DockElement. Stacks that use this account must be switched to another account first.', danger: true, confirmText: 'Disconnect', confirmIcon: Trash2 }))) return;
    await run(a.id, async () => {
      await api.del(`/api/github/accounts/${a.id}`);
      if (accountId === a.id) setAccountId('');
      accounts.reload(true);
    }, 'Account disconnected');
  };

  const repoRows = ((repos.data && repos.data.repos) || []).filter((r) => !q || r.fullName.toLowerCase().includes(q.toLowerCase()) || r.description.toLowerCase().includes(q.toLowerCase()));
  const isCompose = filePath && COMPOSE_RE.test(filePath);

  return (
    <div class="page">
      <PageHead icon={GitHubIcon} title="Sources" actions={<Button variant="primary" icon={CirclePlus} onClick={() => setConnectOpen(true)}>Connect GitHub account</Button>} />
      <Card title="GitHub accounts" icon={GitHubIcon} hint={`${list.length} connected · shared by all environments`} bodyClass="">
        {list.length === 0 ? (
          <Empty icon={GitHubIcon} title={accounts.loading ? 'Loading...' : 'No GitHub account connected'}>
            Connect an account with your username and a personal access token to browse and deploy private repositories.
            <div style={{ marginTop: 10 }}>
              <Button variant="soft" icon={Plug} onClick={() => setConnectOpen(true)}>Connect GitHub</Button>
            </div>
          </Empty>
        ) : (
          <div class="grid grid-3" style={{ padding: 12 }}>
            {list.map((a) => (
              <div key={a.id} class={`card conn-card ${acc === a.id ? 'chip-active' : ''}`} style={acc === a.id ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 2px var(--primary-soft)' } : { cursor: 'pointer' }} onClick={() => { setAccountId(a.id); setRepo(null); setBranch(''); setFilePath(''); }}>
                <div class="avatar">{a.avatarUrl ? <img src={a.avatarUrl} alt="" /> : a.login.slice(0, 2).toUpperCase()}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }} class="truncate">{a.label}</div>
                  <div class="small muted truncate">
                    @{a.login} · added {timeAgo(a.createdAt)}
                    {user && user.role === 'admin' && a.ownerId !== user.id ? ` · owner ${a.owner}` : ''}
                  </div>
                </div>
                <IconButton size="sm" variant="danger" icon={Trash2} title="Disconnect" loading={busy === a.id} onClick={(e) => { e.stopPropagation(); remove(a); }} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {acc && (
        <div class="grid grid-2" style={{ alignItems: 'start' }}>
          <Card title="Repositories" icon={FolderGit2} hint={repos.data ? `${repos.data.repos.length}` : ''} noBody>
            <div class="toolbar" style={{ flexWrap: 'nowrap' }}>
              <div style={{ flex: 1 }}>
                <SearchInput value={q} onInput={setQ} placeholder="Filter repositories" />
              </div>
              <IconButton icon={RefreshCw} title="Reload" onClick={() => repos.reload()} />
            </div>
            <div style={{ maxHeight: 520, overflowY: 'auto' }}>
              {repos.loading && <Empty icon={FolderGit2} title="Loading repositories..."><Spinner /></Empty>}
              {repos.error && <div style={{ padding: 12 }}><Alert type="danger">{repos.error.message}</Alert></div>}
              {repoRows.map((r) => (
                <div key={r.fullName} class={`repo-item ${repo && repo.fullName === r.fullName ? 'on' : ''}`} onClick={() => { setRepo(r); setBranch(''); setFilePath(''); }}>
                  {r.private ? <Lock size={15} class="muted" /> : <Globe size={15} class="muted" />}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div class="truncate" style={{ fontWeight: 600 }}>{r.fullName}</div>
                    <small class="truncate" style={{ display: 'block' }}>{r.description || 'No description'} · {timeAgo(r.updatedAt)}</small>
                  </div>
                </div>
              ))}
              {!repos.loading && repos.data && repoRows.length === 0 && <Empty icon={FolderGit2} title="No repositories match" />}
            </div>
          </Card>
          <Card title="Files" icon={Folder} noBody>
            {!repo ? (
              <Empty icon={FolderGit2} title="Select a repository" />
            ) : (
              <>
                <div class="toolbar">
                  <div style={{ flex: 1 }}>
                    <Select icon={GitBranch} value={br} onChange={(v) => { setBranch(v); setFilePath(''); }} options={((branches.data && branches.data.branches) || [{ name: br }]).map((b) => ({ value: b.name, label: b.name }))} />
                  </div>
                </div>
                <div style={{ maxHeight: 470, overflowY: 'auto', padding: 6 }}>
                  {tree.loading ? <Empty icon={Folder} title="Loading files..."><Spinner /></Empty> : tree.error ? <Alert type="danger">{tree.error.message}</Alert> : tree.data && <FileTree key={`${repo.fullName}@${br}`} entries={tree.data.entries} selected={filePath} onSelect={setFilePath} />}
                </div>
              </>
            )}
          </Card>
        </div>
      )}
      {acc && repo && (
          <Card
            title={filePath || 'Preview'}
            icon={FileCode2}
            actions={
              isCompose && (
                <Button size="sm" variant="primary" icon={Rocket} onClick={() => navigate(`/app/stacks/new?account=${acc}&repo=${encodeURIComponent(repo.fullName)}&branch=${encodeURIComponent(br)}&path=${encodeURIComponent(filePath)}`)}>
                  Deploy as stack
                </Button>
              )
            }
          >
            {!filePath ? (
              <Empty icon={FileCode2} title="Select a file">Compose files are highlighted. Pick one to preview and deploy it.</Empty>
            ) : file.loading ? (
              <Empty icon={FileCode2} title="Loading..."><Spinner /></Empty>
            ) : file.error ? (
              <Alert type="danger">{file.error.message}</Alert>
            ) : (
              <pre class="console" style={{ maxHeight: 470 }}>{file.data && file.data.content}</pre>
            )}
          </Card>
      )}

      <Card title="Other Git servers" icon={Globe}>
        <div class="text-2">
          Public repositories on any HTTPS Git server can be deployed without an account. Create a stack, choose <b>Git repository</b> and select <b>Public repository URL</b>.
        </div>
      </Card>
      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} onDone={() => { setConnectOpen(false); accounts.reload(true); }} />}
    </div>
  );
}
