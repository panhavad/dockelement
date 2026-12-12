import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import YAML from 'yaml';
import {
  Layers, Save, Rocket, Square, Play, Trash2, RotateCw, Pencil, FileCode2, GitBranch, Link2, Timer, Webhook, Copy, CirclePlus, KeyRound, Type,
  Cloud, Waypoints, Globe, Box, Hash, Lock, ScrollText, Container, Upload, ClipboardPaste, CloudDownload, RefreshCw, ExternalLink, CircleCheck,
  TriangleAlert, FolderGit2, Search, ArrowRightLeft,
} from 'lucide-preact';
import { api } from '../api.js';
import { useApi, useAction, toast, appStore, useApp, setEnv, currentEnv } from '../state.js';
import { Link, navigate, query } from '../router.jsx';
import { Card, Badge, Button, IconButton, Field, Input, Select, Switch, Segmented, Alert, Empty, Modal, GitHubIcon, confirmDialog, Spinner } from '../components/ui.jsx';
import { CodeEditor } from '../components/CodeEditor.jsx';
import { PageHead } from '../components/Page.jsx';
import { timeAgo, copyText, containerName, stateColor, formatDate } from '../util.js';
import { stackHealth } from './Stacks.jsx';
import { MigrateModal } from '../components/Migrate.jsx';

const TEMPLATE = `services:
  web:
    image: nginx:1.27-alpine
    restart: unless-stopped
    environment:
      - TZ=\${TZ:-UTC}
`;
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const COMPOSE_FILE_RE = /(^|\/)(docker-)?compose(\.[\w.-]+)?\.ya?ml$/i;
const INTERVALS = [
  { value: '60', label: 'Every minute' },
  { value: '300', label: 'Every 5 minutes' },
  { value: '900', label: 'Every 15 minutes' },
  { value: '3600', label: 'Every hour' },
  { value: '21600', label: 'Every 6 hours' },
];

export function analyzeCompose(text) {
  if (!text || !text.trim()) return { error: 'Compose file is empty.', services: [] };
  try {
    const doc = YAML.parse(text);
    if (!doc || typeof doc !== 'object' || !doc.services || typeof doc.services !== 'object' || Array.isArray(doc.services)) {
      return { error: 'Compose file must define a "services" mapping.', services: [] };
    }
    const services = Object.entries(doc.services).map(([name, s]) => {
      const ports = [];
      for (const p of (s && s.ports) || []) {
        const n = parseInt(typeof p === 'object' ? p.target : String(p).split(':').pop().split('/')[0], 10);
        if (n) ports.push(n);
      }
      for (const e of (s && s.expose) || []) {
        const n = parseInt(e, 10);
        if (n) ports.push(n);
      }
      return { name, image: (s && s.image) || (s && s.build ? '(build)' : ''), ports: [...new Set(ports)] };
    });
    return { services };
  } catch (err) {
    return { error: String(err.message).split('\n')[0], line: err.linePos && err.linePos[0] && err.linePos[0].line, services: [] };
  }
}

const emptyTunnel = { connectionId: '', accountId: '', tunnelId: '', zoneId: '', zoneName: '', subdomain: '', service: '', port: '', scheme: 'http' };

function fromStack(s) {
  let subdomain = '';
  if (s.tunnel) subdomain = s.tunnel.zoneName && s.tunnel.hostname.endsWith(`.${s.tunnel.zoneName}`) ? s.tunnel.hostname.slice(0, -(s.tunnel.zoneName.length + 1)) : s.tunnel.zoneName ? '' : s.tunnel.hostname;
  return {
    name: s.name,
    source: s.source,
    compose: s.compose || '',
    env: s.env || [],
    git: { provider: 'github', accountId: '', repo: '', url: '', branch: 'main', composePath: 'docker-compose.yml', ...(s.git || {}) },
    polling: s.polling || { enabled: false, intervalSec: 300 },
    webhook: !!s.webhookUrl,
    tunnelEnabled: !!s.tunnel,
    tunnel: s.tunnel ? { ...emptyTunnel, ...s.tunnel, port: String(s.tunnel.port), subdomain } : { ...emptyTunnel },
  };
}

function fromQuery(q) {
  const repoName = q.repo ? q.repo.split('/')[1] : '';
  return {
    name: repoName.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 63),
    source: q.repo || q.git ? 'git' : 'editor',
    compose: TEMPLATE,
    env: [],
    git: { provider: q.repo || !q.git ? 'github' : 'url', accountId: q.account || '', repo: q.repo || '', url: '', branch: q.branch || '', composePath: q.path || '' },
    polling: { enabled: false, intervalSec: 300 },
    webhook: false,
    tunnelEnabled: false,
    tunnel: { ...emptyTunnel },
  };
}

function EnvPasteModal({ onClose, onApply }) {
  const [text, setText] = useState('');
  const parse = () => {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const i = line.indexOf('=');
      if (i <= 0) continue;
      let v = line.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      out.push({ key: line.slice(0, i).trim().replace(/^export\s+/, ''), value: v });
    }
    onApply(out);
  };
  return (
    <Modal
      title="Paste .env content"
      icon={ClipboardPaste}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={CirclePlus} onClick={parse} disabled={!text.trim()}>
            Add variables
          </Button>
        </>
      }
    >
      <div class="text-2 small">One KEY=value per line. Comments and blank lines are ignored; existing keys are overwritten.</div>
      <textarea class="textarea mono" rows={10} value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder={'DATABASE_URL=postgres://...\nTZ=Asia/Tokyo'} />
    </Modal>
  );
}

export function StackEditor({ id }) {
  const isNew = !id;
  const app = useApp();
  const env = currentEnv(app);
  const [form, setForm] = useState(() => (isNew ? fromQuery(query()) : null));
  const [stack, setStack] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, run] = useAction();
  const [pasteOpen, setPasteOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [repoFilter, setRepoFilter] = useState('');
  const logRef = useRef(null);

  const loadStack = useCallback(async (resetForm) => {
    try {
      const { stack: s } = await api.get(`/api/stacks/${id}`);
      if ((s.envId || 'local') !== appStore.get().envId) {
        // Containers of this stack live in another environment: follow it.
        setEnv(s.envId || 'local');
        return s;
      }
      setStack(s);
      if (resetForm) setForm(fromStack(s));
      return s;
    } catch (err) {
      setLoadError(err);
      return null;
    }
  }, [id]);

  useEffect(() => {
    if (!isNew) loadStack(true);
  }, [id]);

  const deploying = stack && (stack.status === 'deploying' || stack.busy);
  useEffect(() => {
    if (isNew || !stack) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && loadStack(false), deploying ? 1500 : 10000);
    return () => clearInterval(t);
  }, [isNew, !!stack, deploying]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [stack && stack.log && stack.log.length]);

  const containers = useApi(!isNew && stack ? '/api/docker/containers/json?all=1' : null, { interval: 5000 });
  const ghAccounts = useApi('/api/github/accounts');
  const cfConns = useApi('/api/cloudflare/accounts');

  const g = form ? form.git : {};
  const t = form ? form.tunnel : emptyTunnel;
  const github = form && form.source === 'git' && g.provider === 'github';
  const repos = useApi(github && g.accountId ? `/api/github/accounts/${g.accountId}/repos` : null);
  const branches = useApi(github && g.accountId && g.repo ? `/api/github/accounts/${g.accountId}/repos/${g.repo}/branches` : null);
  const tree = useApi(github && g.accountId && g.repo && g.branch ? `/api/github/accounts/${g.accountId}/repos/${g.repo}/tree?ref=${encodeURIComponent(g.branch)}` : null);
  const file = useApi(github && g.accountId && g.repo && g.branch && g.composePath ? `/api/github/accounts/${g.accountId}/repos/${g.repo}/file?ref=${encodeURIComponent(g.branch)}&path=${encodeURIComponent(g.composePath)}` : null);
  const conn = cfConns.data && cfConns.data.connections.find((c) => c.id === t.connectionId);
  const tunnels = useApi(form && form.tunnelEnabled && t.connectionId && t.accountId ? `/api/cloudflare/accounts/${t.connectionId}/tunnels?accountId=${t.accountId}` : null);
  const zones = useApi(form && form.tunnelEnabled && t.connectionId && t.accountId ? `/api/cloudflare/accounts/${t.connectionId}/zones?accountId=${t.accountId}` : null);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setGit = (patch) => setForm((f) => ({ ...f, git: { ...f.git, ...patch } }));
  const setTunnel = (patch) => setForm((f) => ({ ...f, tunnel: { ...f.tunnel, ...patch } }));

  // sensible defaults as remote data arrives
  useEffect(() => {
    if (github && !g.accountId && ghAccounts.data && ghAccounts.data.accounts.length) setGit({ accountId: ghAccounts.data.accounts[0].id });
  }, [github, ghAccounts.data]);
  useEffect(() => {
    if (github && g.repo && !g.branch && repos.data) {
      const r = repos.data.repos.find((x) => x.fullName === g.repo);
      if (r) setGit({ branch: r.defaultBranch });
    }
  }, [repos.data, g.repo]);
  useEffect(() => {
    if (github && tree.data && !g.composePath) {
      const c = tree.data.entries.find((e) => e.type === 'blob' && COMPOSE_FILE_RE.test(e.path));
      if (c) setGit({ composePath: c.path });
    }
  }, [tree.data]);
  useEffect(() => {
    if (form && form.tunnelEnabled && !t.connectionId && cfConns.data && cfConns.data.connections.length) {
      const assigned = env.assignedTunnel || env.tunnel;
      const own = assigned && cfConns.data.connections.find((c) => c.id === assigned.connectionId);
      if (own) setTunnel({ connectionId: own.id, accountId: assigned.accountId, tunnelId: assigned.tunnelId });
      else {
        const c = cfConns.data.connections[0];
        setTunnel({ connectionId: c.id, accountId: c.accounts[0] && c.accounts[0].id });
      }
    }
  }, [form && form.tunnelEnabled, cfConns.data]);

  const composeText = form ? (form.source === 'editor' ? form.compose : github ? (file.data ? file.data.content : '') : (stack && stack.compose) || '') : '';
  const analysis = useMemo(() => analyzeCompose(composeText), [composeText]);
  const serviceInfo = analysis.services.find((s) => s.name === t.service);

  useEffect(() => {
    if (!form || !form.tunnelEnabled || !analysis.services.length) return;
    if (!t.service || !analysis.services.some((s) => s.name === t.service)) {
      const s = analysis.services[0];
      setTunnel({ service: s.name, port: t.port || String(s.ports[0] || 80) });
    }
  }, [form && form.tunnelEnabled, analysis.services.map((s) => s.name).join()]);

  if (loadError) {
    return (
      <div class="page">
        <Card>
          <Empty icon={Layers} title="Stack not found">
            {loadError.message} <Link href="/app/stacks">Back to stacks</Link>
          </Empty>
        </Card>
      </div>
    );
  }
  if (!form) {
    return (
      <div class="page">
        <Card>
          <Empty icon={Layers} title="Loading stack...">
            <Spinner />
          </Empty>
        </Card>
      </div>
    );
  }

  const hostname = t.zoneName ? (t.subdomain ? `${t.subdomain}.${t.zoneName}` : t.zoneName) : t.subdomain;
  const problems = [];
  if (isNew && !NAME_RE.test(form.name)) problems.push('Enter a valid stack name.');
  if (form.source === 'editor' && analysis.error) problems.push('Fix the compose file.');
  if (form.source === 'git' && github && (!g.accountId || !g.repo || !g.branch || !g.composePath)) problems.push('Select a repository, branch and compose file.');
  if (form.source === 'git' && !github && (!/^https:\/\//.test(g.url || '') || !g.branch || !g.composePath)) problems.push('Enter the repository URL, branch and compose path.');
  if (form.tunnelEnabled && (!t.tunnelId || !t.service || !t.port || !hostname)) problems.push('Complete the tunnel settings.');

  const payload = (deploy, pull) => {
    const tunnelObj = tunnels.data && tunnels.data.tunnels.find((x) => x.id === t.tunnelId);
    const p = {
      env: form.env.filter((e) => e.key.trim()).map((e) => ({ key: e.key.trim(), value: e.value })),
      polling: { enabled: form.source === 'git' && !!form.polling.enabled, intervalSec: Number(form.polling.intervalSec) || 300 },
      webhook: form.webhook,
      tunnel: form.tunnelEnabled
        ? { connectionId: t.connectionId, accountId: t.accountId, tunnelId: t.tunnelId, tunnelName: (tunnelObj && tunnelObj.name) || t.tunnelName || '', zoneId: t.zoneId, zoneName: t.zoneName, hostname, service: t.service, port: Number(t.port), scheme: t.scheme }
        : null,
      deploy,
      pull,
    };
    if (isNew) {
      p.name = form.name;
      p.source = form.source;
      p.envId = appStore.get().envId;
    }
    if (form.source === 'editor') p.compose = form.compose;
    else p.git = github ? { provider: 'github', accountId: g.accountId, repo: g.repo, branch: g.branch, composePath: g.composePath } : { provider: 'url', url: g.url, branch: g.branch, composePath: g.composePath };
    return p;
  };

  const save = (deploy, pull = false) =>
    run(deploy ? (pull ? 'pull' : 'deploy') : 'save', async () => {
      if (problems.length) throw new Error(problems[0]);
      if (isNew) {
        const { stack: s } = await api.post('/api/stacks', payload(deploy, pull));
        window.dispatchEvent(new CustomEvent('de-stacks-changed'));
        navigate(`/app/stacks/${s.id}`, { replace: true });
      } else {
        const { stack: s } = await api.put(`/api/stacks/${id}`, payload(deploy, pull));
        setStack(s);
        setForm(fromStack(s));
        window.dispatchEvent(new CustomEvent('de-stacks-changed'));
      }
    }, deploy ? 'Deployment started' : 'Stack saved');

  const lifecycle = (action) =>
    run(action, async () => {
      const { stack: s } = await api.post(`/api/stacks/${id}/${action}`);
      setStack(s);
      containers.reload(true);
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
    }, `Stack ${action === 'stop' ? 'stopped' : action === 'start' ? 'started' : 'restarted'}`);

  const remove = async () => {
    const ok = await confirmDialog({ title: `Delete stack ${form.name}?`, message: 'Containers are stopped and removed. Linked tunnel routes and DNS records are removed as well.', confirmText: 'Delete stack', danger: true, checkbox: 'Also remove named volumes (data loss)', confirmIcon: Trash2 });
    if (!ok) return;
    await run('delete', async () => {
      await api.del(`/api/stacks/${id}${ok.checked ? '?volumes=1' : ''}`);
      window.dispatchEvent(new CustomEvent('de-stacks-changed'));
      navigate('/app/stacks');
    }, 'Stack deleted');
  };

  const checkUpdates = () =>
    run('check', async () => {
      const r = await api.post(`/api/stacks/${id}/check`);
      toast(r.updateAvailable ? `New commit ${r.remoteCommit.slice(0, 7)} available.` : 'The stack is up to date.', r.updateAvailable ? 'info' : 'success');
    });

  const ownContainers = stack ? (containers.data || []).filter((c) => c.Labels && c.Labels['com.docker.compose.project'] === stack.name) : [];
  const health = stack ? stackHealth(stack, containers.data || []) : null;
  const ghList = (ghAccounts.data && ghAccounts.data.accounts) || [];
  const repoOptions = ((repos.data && repos.data.repos) || []).filter((r) => !repoFilter || r.fullName.toLowerCase().includes(repoFilter.toLowerCase()) || r.fullName === g.repo);
  const composeCandidates = ((tree.data && tree.data.entries) || []).filter((e) => e.type === 'blob' && /\.ya?ml$/i.test(e.path)).sort((a, b) => Number(COMPOSE_FILE_RE.test(b.path)) - Number(COMPOSE_FILE_RE.test(a.path)));

  const updateEnv = (i, patch) => set({ env: form.env.map((e, k) => (k === i ? { ...e, ...patch } : e)) });

  return (
    <div class="page">
      <PageHead
        crumbs={[{ label: env.name, href: '/app/environments' }, { label: 'Stacks', href: '/app/stacks' }]}
        title={isNew ? 'New stack' : form.name}
        actions={
          <>
            <Button variant="success" icon={Save} loading={busy === 'save'} onClick={() => save(false)} disabled={deploying}>
              {isNew ? 'Save without deploying' : 'Save'}
            </Button>
            {!isNew && (
              <>
                <Button icon={CloudDownload} loading={busy === 'pull'} disabled={deploying} onClick={() => save(true, true)} title="Pull the newest images and redeploy">
                  Pull &amp; redeploy
                </Button>
                {form.source === 'git' && (
                  <Button icon={RefreshCw} loading={busy === 'check'} onClick={checkUpdates}>
                    Check updates
                  </Button>
                )}
                {health && health.running ? (
                  <Button icon={Square} loading={busy === 'stop'} disabled={deploying} onClick={() => lifecycle('stop')}>
                    Stop
                  </Button>
                ) : (
                  <Button icon={Play} loading={busy === 'start'} disabled={deploying || !health || !health.total} onClick={() => lifecycle('start')}>
                    Start
                  </Button>
                )}
                <Button icon={RotateCw} loading={busy === 'restart'} disabled={deploying || !health || !health.total} onClick={() => lifecycle('restart')}>
                  Restart
                </Button>
                <Button icon={ArrowRightLeft} disabled={deploying} onClick={() => setMoving(true)} title="Move the stack, its data and its tunnel route to another environment">
                  Move
                </Button>
                <Button variant="danger" icon={Trash2} loading={busy === 'delete'} disabled={deploying} onClick={remove}>
                  Delete
                </Button>
              </>
            )}
          </>
        }
      />

      <Card bodyClass="card-body">
        <div class="row-end">
          <Field label="Stack name" help={isNew ? 'Lowercase letters, digits, "-" and "_".' : 'Used as the Compose project name.'} style={{ width: 280 }}>
            <Input icon={Layers} value={form.name} onInput={(v) => set({ name: v.toLowerCase() })} disabled={!isNew} placeholder="my-app" invalid={isNew && form.name && !NAME_RE.test(form.name)} />
          </Field>
          <Field as="div" label="Source" help={form.source === 'git' ? 'Deploy a compose file from a Git repository.' : 'Write the compose file in the browser.'}>
            <Segmented
              value={form.source}
              onChange={(v) => isNew && set({ source: v })}
              options={[
                { value: 'editor', label: 'Web editor', icon: Pencil, disabled: !isNew },
                { value: 'git', label: 'Git repository', icon: FolderGit2, disabled: !isNew },
              ]}
            />
          </Field>
          <span class="spacer" />
          {stack && (
            <div class="stack-v" style={{ alignItems: 'flex-end', gap: 4 }}>
              <Badge color={health.color} title={stack.error}>
                {health.text}
              </Badge>
              <span class="small muted">
                {stack.lastDeployAt ? `Deployed ${timeAgo(stack.lastDeployAt)}` : stack.importedAt ? `Imported ${timeAgo(stack.importedAt)}` : 'Never deployed'}
                {stack.git && stack.git.commit ? ` · commit ${stack.git.commit.slice(0, 7)}` : ''}
              </span>
              {stack.url && (
                <a href={stack.url} target="_blank" rel="noopener noreferrer" class="row small" style={{ gap: 4 }}>
                  <Globe size={13} />
                  {stack.url}
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          )}
        </div>
        {stack && stack.error && stack.status === 'error' && (
          <div style={{ marginTop: 12 }}>
            <Alert type="danger">
              <b>Last deployment failed:</b> {stack.error}
            </Alert>
          </div>
        )}
      </Card>

      {form.source === 'editor' ? (
        <Card
          title="Compose file"
          icon={FileCode2}
          hint={analysis.error ? '' : `${analysis.services.length} service(s)`}
          actions={
            <label class="btn btn-sm btn-plain" title="Load a compose file from disk">
              <Upload size={14} /> Load file
              <input
                type="file"
                accept=".yml,.yaml,text/yaml"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const f = e.currentTarget.files[0];
                  if (f) set({ compose: await f.text() });
                }}
              />
            </label>
          }
        >
          <CodeEditor value={form.compose} onInput={(v) => set({ compose: v })} errorLine={analysis.line} placeholder="services:" />
          <div class="row" style={{ marginTop: 8, justifyContent: 'space-between' }}>
            {analysis.error ? (
              <span class="row small" style={{ color: 'var(--danger)', gap: 6 }}>
                <TriangleAlert size={14} /> {analysis.error}
              </span>
            ) : (
              <span class="row small" style={{ gap: 6 }}>
                <CircleCheck size={14} color="var(--success)" />
                Valid compose file:
                {analysis.services.map((s) => (
                  <span class="chip" key={s.name}>
                    <Box size={12} />
                    {s.name}
                  </span>
                ))}
              </span>
            )}
          </div>
        </Card>
      ) : (
        <Card title="Git repository" icon={GitHubIcon} hint={github && g.repo ? g.repo : ''}>
          <div class="stack-v">
            <div class="grid grid-3">
              <Field label="Account">
                <Select
                  icon={GitHubIcon}
                  value={github ? g.accountId : '__url'}
                  onChange={(v) => (v === '__url' ? setGit({ provider: 'url', accountId: '' }) : setGit({ provider: 'github', accountId: v, repo: '', branch: '', composePath: '' }))}
                  options={[...ghList.map((a) => ({ value: a.id, label: `${a.label} (${a.login})` })), { value: '__url', label: 'Public repository URL' }]}
                  placeholder={ghList.length ? undefined : 'No GitHub account connected'}
                />
              </Field>
              {github ? (
                <>
                  <Field label="Repository" help={repos.loading ? 'Loading repositories...' : repos.error ? repos.error.message : `${(repos.data && repos.data.repos.length) || 0} repositories`}>
                    <Select
                      icon={FolderGit2}
                      value={g.repo}
                      onChange={(v) => setGit({ repo: v, branch: '', composePath: '' })}
                      options={repoOptions.map((r) => ({ value: r.fullName, label: `${r.fullName}${r.private ? ' (private)' : ''}` }))}
                      placeholder="Select a repository"
                      disabled={!g.accountId}
                    />
                  </Field>
                  <Field label="Filter repositories">
                    <Input icon={Search} value={repoFilter} onInput={setRepoFilter} placeholder="Type to filter the list" disabled={!repos.data} />
                  </Field>
                </>
              ) : (
                <Field label="Repository URL" help="Public HTTPS URL, for example https://github.com/org/repo.git" style={{ gridColumn: 'span 2' }}>
                  <Input icon={Link2} value={g.url} onInput={(v) => setGit({ url: v.trim() })} placeholder="https://github.com/owner/repo.git" disabled={!isNew && stack && stack.git && stack.git.provider === 'github'} />
                </Field>
              )}
            </div>
            <div class="grid grid-3">
              <Field label="Branch">
                {github ? (
                  <Select icon={GitBranch} value={g.branch} onChange={(v) => setGit({ branch: v, composePath: '' })} options={((branches.data && branches.data.branches) || []).map((b) => ({ value: b.name, label: b.name }))} placeholder={branches.loading ? 'Loading...' : 'Select a branch'} disabled={!g.repo} />
                ) : (
                  <Input icon={GitBranch} value={g.branch} onInput={(v) => setGit({ branch: v.trim() })} placeholder="main" />
                )}
              </Field>
              <Field label="Compose file path" help={github && tree.data ? `${composeCandidates.length} YAML file(s) in branch` : 'Relative to the repository root.'}>
                {github ? (
                  <Select icon={FileCode2} value={g.composePath} onChange={(v) => setGit({ composePath: v })} options={composeCandidates.map((e) => ({ value: e.path, label: e.path }))} placeholder={tree.loading ? 'Loading files...' : 'Select the compose file'} disabled={!g.branch} />
                ) : (
                  <Input icon={FileCode2} value={g.composePath} onInput={(v) => setGit({ composePath: v.trim() })} placeholder="docker-compose.yml" />
                )}
              </Field>
              <Field as="div" label="Automatic updates (polling)" help="Redeploy when a new commit is pushed to the branch.">
                <div class="row" style={{ height: 34, flexWrap: 'nowrap' }}>
                  <Switch checked={form.polling.enabled} onChange={(v) => set({ polling: { ...form.polling, enabled: v } })} />
                  <div style={{ flex: 1 }}>
                    <Select icon={Timer} value={String(form.polling.intervalSec)} onChange={(v) => set({ polling: { ...form.polling, intervalSec: Number(v) } })} options={INTERVALS.some((i) => i.value === String(form.polling.intervalSec)) ? INTERVALS : [...INTERVALS, { value: String(form.polling.intervalSec), label: `Every ${form.polling.intervalSec}s` }]} disabled={!form.polling.enabled} />
                  </div>
                </div>
              </Field>
            </div>
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <Switch checked={form.webhook} onChange={(v) => set({ webhook: v })} label="Redeploy webhook" />
              {stack && stack.webhookUrl && form.webhook && (
                <div class="row" style={{ flex: 1, justifyContent: 'flex-end' }}>
                  <div style={{ flex: '0 1 560px' }}>
                    <Input icon={Webhook} value={stack.webhookUrl} readOnly end={<IconButton size="sm" icon={Copy} title="Copy webhook URL" onClick={() => copyText(stack.webhookUrl).then(() => toast.success('Webhook URL copied'))} />} />
                  </div>
                </div>
              )}
              {form.webhook && (!stack || !stack.webhookUrl) && <span class="small muted">The webhook URL appears after saving.</span>}
            </div>
            {stack && stack.polling && stack.polling.enabled && (
              <div class="small muted row" style={{ gap: 6 }}>
                <Timer size={13} /> Last checked {stack.polling.lastCheckAt ? timeAgo(stack.polling.lastCheckAt) : 'not yet'}
                {stack.polling.lastError && <span style={{ color: 'var(--danger)' }}>· {stack.polling.lastError}</span>}
              </div>
            )}
            {composeText ? (
              <details>
                <summary class="small" style={{ cursor: 'pointer', color: 'var(--primary)' }}>
                  Preview {g.composePath || 'compose file'} ({analysis.error ? 'invalid' : `${analysis.services.length} service(s)`})
                </summary>
                <pre class="console" style={{ marginTop: 8 }}>{composeText}</pre>
              </details>
            ) : github && file.loading ? (
              <span class="small muted row" style={{ gap: 6 }}>
                <Spinner size={13} /> Loading compose file...
              </span>
            ) : null}
            {!ghList.length && github && (
              <Alert>
                No GitHub account connected yet. <Link href="/app/sources">Connect an account</Link> or choose "Public repository URL".
              </Alert>
            )}
          </div>
        </Card>
      )}

      <Card
        title="Environment variables"
        icon={KeyRound}
        hint={`${form.env.length} variable(s)`}
        noBody
      >
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th style={{ width: '35%' }}>Name</th>
                <th>Value</th>
                <th class="actions" />
              </tr>
            </thead>
            <tbody>
              {form.env.length === 0 && (
                <tr>
                  <td colSpan={4} class="muted small" style={{ textAlign: 'center', padding: 16 }}>
                    No variables. They are passed to Docker Compose for <code>{'${VAR}'}</code> interpolation and stored encrypted.
                  </td>
                </tr>
              )}
              {form.env.map((e, i) => (
                <tr key={i}>
                  <td class="muted">{i + 1}</td>
                  <td>
                    <Input size="sm" icon={KeyRound} value={e.key} onInput={(v) => updateEnv(i, { key: v.replace(/[^A-Za-z0-9_]/g, '_') })} placeholder="VARIABLE_NAME" />
                  </td>
                  <td>
                    <Input size="sm" icon={Type} value={e.value} onInput={(v) => updateEnv(i, { value: v })} placeholder="value" />
                  </td>
                  <td class="actions">
                    <IconButton size="sm" variant="primary" icon={Copy} title="Duplicate" onClick={() => set({ env: [...form.env.slice(0, i + 1), { ...e }, ...form.env.slice(i + 1)] })} />
                    <IconButton size="sm" variant="danger" icon={Trash2} title="Remove" onClick={() => set({ env: form.env.filter((_, k) => k !== i) })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div class="card-foot">
          <div class="row">
            <Button variant="soft" icon={CirclePlus} onClick={() => set({ env: [...form.env, { key: '', value: '' }] })}>
              Add variable
            </Button>
            <Button icon={ClipboardPaste} onClick={() => setPasteOpen(true)}>
              Paste .env
            </Button>
          </div>
        </div>
      </Card>

      <Card
        title="Publish with Cloudflare Tunnel"
        icon={Cloud}
        actions={<Switch checked={form.tunnelEnabled} onChange={(v) => set({ tunnelEnabled: v })} label={form.tunnelEnabled ? 'Enabled' : 'Disabled'} />}
      >
        {!form.tunnelEnabled ? (
          <div class="text-2 small">Turn this on to make a service reachable at a public HTTPS hostname as soon as the stack is deployed. DockElement attaches the service to the tunnel network, adds the ingress rule and creates the DNS record.</div>
        ) : !cfConns.data || !cfConns.data.connections.length ? (
          <Alert>
            No Cloudflare connection yet. <Link href="/app/tunnels">Connect Cloudflare</Link> first, then come back to pick a tunnel.
          </Alert>
        ) : (
          <div class="stack-v">
            {env.assignedTunnel ? (
              <Alert icon={Waypoints}>
                Stacks on <b>{env.name}</b> publish through <b>{env.assignedTunnel.tunnelName}</b>, the tunnel assigned to this environment{t.tunnelId && t.tunnelId !== env.assignedTunnel.tunnelId ? <>. You picked a different tunnel - make sure its connector runs on {env.name}</> : ''}.
              </Alert>
            ) : env.type === 'edge' ? (
              <Alert icon={Waypoints}>
                This stack runs on <b>{env.name}</b>. Pick a tunnel whose cloudflared connector runs on that machine, or <Link href="/app/environments">assign one to the environment</Link> so it is selected by default.
              </Alert>
            ) : null}
            <div class="grid grid-3">
              <Field label="Cloudflare connection">
                <Select icon={Cloud} value={t.connectionId} onChange={(v) => {
                  const c = cfConns.data.connections.find((x) => x.id === v);
                  setTunnel({ connectionId: v, accountId: c && c.accounts[0] ? c.accounts[0].id : '', tunnelId: '', zoneId: '', zoneName: '' });
                }} options={cfConns.data.connections.map((c) => ({ value: c.id, label: c.label }))} />
              </Field>
              <Field label="Cloudflare account">
                <Select icon={Cloud} value={t.accountId} onChange={(v) => setTunnel({ accountId: v, tunnelId: '', zoneId: '', zoneName: '' })} options={((conn && conn.accounts) || []).map((a) => ({ value: a.id, label: a.name }))} />
              </Field>
              <Field label="Tunnel" help={tunnels.error ? tunnels.error.message : tunnels.loading ? 'Loading tunnels...' : ''}>
                <Select icon={Waypoints} value={t.tunnelId} onChange={(v) => setTunnel({ tunnelId: v })} options={((tunnels.data && tunnels.data.tunnels) || []).map((x) => ({ value: x.id, label: `${x.name} (${x.status})` }))} placeholder="Select a tunnel" />
              </Field>
            </div>
            <div class="grid grid-4">
              <Field label="Service" help={serviceInfo && serviceInfo.image ? serviceInfo.image : 'Compose service to publish'}>
                {analysis.services.length ? (
                  <Select icon={Box} value={t.service} onChange={(v) => {
                    const s = analysis.services.find((x) => x.name === v);
                    setTunnel({ service: v, port: String((s && s.ports[0]) || t.port || 80) });
                  }} options={analysis.services.map((s) => ({ value: s.name, label: s.name }))} />
                ) : (
                  <Input icon={Box} value={t.service} onInput={(v) => setTunnel({ service: v.trim() })} placeholder="web" />
                )}
              </Field>
              <Field label="Container port" help={serviceInfo && serviceInfo.ports.length ? `Detected: ${serviceInfo.ports.join(', ')}` : 'Port the app listens on inside the container'}>
                <Input icon={Hash} type="number" min="1" max="65535" value={t.port} onInput={(v) => setTunnel({ port: v })} placeholder="80" />
              </Field>
              <Field label="Origin protocol">
                <Select icon={Lock} value={t.scheme} onChange={(v) => setTunnel({ scheme: v })} options={[{ value: 'http', label: 'HTTP' }, { value: 'https', label: 'HTTPS' }]} />
              </Field>
              <Field label="Subdomain">
                <Input icon={Globe} value={t.subdomain} onInput={(v) => setTunnel({ subdomain: v.toLowerCase().replace(/[^a-z0-9.-]/g, '') })} placeholder="app" suffix={t.zoneName ? `.${t.zoneName}` : undefined} />
              </Field>
            </div>
            <div class="grid grid-3">
              <Field label="Domain (zone)" help={zones.error ? zones.error.message : 'A proxied CNAME record is created in this zone.'}>
                <Select icon={Globe} value={t.zoneId} onChange={(v) => {
                  const z = zones.data && zones.data.zones.find((x) => x.id === v);
                  setTunnel({ zoneId: v, zoneName: z ? z.name : '' });
                }} options={((zones.data && zones.data.zones) || []).map((z) => ({ value: z.id, label: z.name }))} placeholder="Select a domain" />
              </Field>
              <div class="field" style={{ gridColumn: 'span 2', justifyContent: 'flex-end' }}>
                <span class="field-label">Result</span>
                <div class="row">
                  <span class="hostname-preview">
                    <Globe size={13} />
                    https://{hostname || '...'}
                  </span>
                  <span class="muted small">routes to</span>
                  <span class="hostname-preview">
                    <Container size={13} />
                    {t.scheme}://{form.name || 'stack'}-{t.service || 'service'}-1:{t.port || '?'}
                  </span>
                </div>
              </div>
            </div>
            {stack && stack.tunnel && stack.tunnel.publishedAt && (
              <span class="small muted row" style={{ gap: 6 }}>
                <CircleCheck size={13} color="var(--success)" /> Published {timeAgo(stack.tunnel.publishedAt)} as {stack.tunnel.publishedService}
              </span>
            )}
          </div>
        )}
      </Card>

      <Card bodyClass="card-body">
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="text-2 small">
            {problems.length ? (
              <span class="row" style={{ gap: 6, color: 'var(--warning)' }}>
                <TriangleAlert size={14} /> {problems[0]}
              </span>
            ) : (
              'Deploying runs docker compose up -d with your settings.'
            )}
          </span>
          <Button variant="primary" icon={Rocket} loading={busy === 'deploy' || deploying} disabled={deploying} onClick={() => save(true)}>
            {isNew ? 'Deploy the stack' : stack && stack.status === 'migrating' ? 'Moving...' : deploying ? 'Deploying...' : 'Update & redeploy'}
          </Button>
        </div>
      </Card>

      {!isNew && (
        <Card title="Containers" icon={Container} hint={`${ownContainers.length} container(s)`} bodyClass="">
          <table class="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Service</th>
                <th>State</th>
                <th>Image</th>
                <th>Status</th>
                <th class="actions" />
              </tr>
            </thead>
            <tbody>
              {ownContainers.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <Empty icon={Container} title="No containers">
                      Deploy the stack to create its containers.
                    </Empty>
                  </td>
                </tr>
              ) : (
                ownContainers.map((c) => (
                  <tr key={c.Id}>
                    <td class="name-cell">
                      <Link href={`/app/containers/${c.Id}`}>{containerName(c)}</Link>
                    </td>
                    <td>{c.Labels['com.docker.compose.service']}</td>
                    <td>
                      <Badge color={stateColor(c.State)}>{c.State}</Badge>
                    </td>
                    <td class="mono small">{c.Image}</td>
                    <td class="small text-2">{c.Status}</td>
                    <td class="actions">
                      <IconButton size="sm" icon={ScrollText} title="Logs" onClick={() => navigate(`/app/containers/${c.Id}?tab=logs`)} />
                      {c.State === 'running' ? (
                        <IconButton size="sm" icon={Square} title="Stop" onClick={() => run(`c-${c.Id}`, async () => { await api.post(`/api/docker/containers/${c.Id}/stop`); containers.reload(true); })} />
                      ) : (
                        <IconButton size="sm" variant="success" icon={Play} title="Start" onClick={() => run(`c-${c.Id}`, async () => { await api.post(`/api/docker/containers/${c.Id}/start`); containers.reload(true); })} />
                      )}
                      <IconButton size="sm" icon={RotateCw} title="Restart" onClick={() => run(`c-${c.Id}`, async () => { await api.post(`/api/docker/containers/${c.Id}/restart`); containers.reload(true); }, 'Container restarted')} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      )}

      {!isNew && (
        <Card title="Deployment log" icon={ScrollText} hint={stack && stack.lastDeployAt ? `Last deploy ${formatDate(stack.lastDeployAt)}` : ''} actions={deploying ? <Badge color="blue">Running</Badge> : null}>
          <div class="console" ref={logRef}>
            {stack && stack.log && stack.log.length ? (
              stack.log.map((l, i) => (
                <div key={i} class={/ERROR|failed/i.test(l) ? 'err' : /successfully|Started|Deployed commit|Publishing/.test(l) ? 'ok' : /\$ docker/.test(l) ? 'dim' : ''}>
                  {l}
                </div>
              ))
            ) : (
              <span class="dim">No deployments yet.</span>
            )}
          </div>
        </Card>
      )}

      {moving && stack && (
        <MigrateModal
          stack={stack}
          onClose={() => setMoving(false)}
          onStarted={(s) => {
            setMoving(false);
            setStack(s);
          }}
        />
      )}
      {pasteOpen && (
        <EnvPasteModal
          onClose={() => setPasteOpen(false)}
          onApply={(vars) => {
            const map = new Map(form.env.map((e) => [e.key, e]));
            for (const v of vars) map.set(v.key, v);
            set({ env: [...map.values()] });
            setPasteOpen(false);
          }}
        />
      )}
    </div>
  );
}
