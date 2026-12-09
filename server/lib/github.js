import { HttpError } from './http.js';

async function call(base, token, method, apiPath, body, extraHeaders = {}) {
  let res;
  try {
    res = await fetch(base + apiPath, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'DockElement',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new HttpError(502, `GitHub is not reachable: ${err.message}`);
  }
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch { /* plain text */ }
  if (!res.ok) {
    const msg = (data && data.message) || `GitHub responded with ${res.status}`;
    throw new HttpError(res.status === 401 ? 400 : res.status === 404 ? 404 : 502, `GitHub: ${msg}`);
  }
  return { data, headers: res.headers };
}

export function githubClient(cfg, token) {
  const base = cfg.githubApi;
  return {
    async user() {
      return (await call(base, token, 'GET', '/user')).data;
    },
    async repos() {
      const all = [];
      for (let page = 1; page <= 10; page++) {
        const { data } = await call(base, token, 'GET', `/user/repos?per_page=100&sort=updated&page=${page}&affiliation=owner,collaborator,organization_member`);
        if (!Array.isArray(data)) break;
        all.push(...data);
        if (data.length < 100) break;
      }
      return all.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        name: r.name,
        owner: r.owner && r.owner.login,
        private: !!r.private,
        defaultBranch: r.default_branch,
        description: r.description || '',
        updatedAt: r.updated_at || r.pushed_at,
        cloneUrl: r.clone_url,
        htmlUrl: r.html_url,
        language: r.language || '',
      }));
    },
    async branches(fullName) {
      const { data } = await call(base, token, 'GET', `/repos/${fullName}/branches?per_page=100`);
      return (data || []).map((b) => ({ name: b.name, sha: b.commit && b.commit.sha }));
    },
    async tree(fullName, ref) {
      const { data } = await call(base, token, 'GET', `/repos/${fullName}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
      return { truncated: !!(data && data.truncated), entries: ((data && data.tree) || []).map((e) => ({ path: e.path, type: e.type, size: e.size || 0 })) };
    },
    async file(fullName, ref, filePath) {
      const { data } = await call(base, token, 'GET', `/repos/${fullName}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
      if (!data || data.type !== 'file') throw new HttpError(400, 'Path is not a file.');
      return { path: data.path, size: data.size, content: Buffer.from(data.content || '', 'base64').toString('utf8') };
    },
  };
}

export function validateRepoName(fullName) {
  if (typeof fullName !== 'string' || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(fullName) || fullName.includes('..')) {
    throw new HttpError(400, 'Invalid repository name.');
  }
  return fullName;
}
