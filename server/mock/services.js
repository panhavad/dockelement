/* Mock Docker Engine / GitHub / Cloudflare APIs for local development and tests. */
import http from 'node:http';
import crypto from 'node:crypto';
import nodeFs from 'node:fs';
import posix from 'node:path/posix';
import { buildTar } from '../lib/tar.js';

const hex = (n = 64) => crypto.randomBytes(n / 2).toString('hex');
const nowSec = () => Math.floor(Date.now() / 1000);
const IMAGE_PATH_ENV = 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

function jsonServer(routes) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = null;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    const send = (status, data, headers = {}) => {
      if (Buffer.isBuffer(data)) {
        res.writeHead(status, { 'Content-Type': 'application/vnd.docker.raw-stream', ...headers });
        return res.end(data);
      }
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      return res.end(data === undefined ? '' : JSON.stringify(data));
    };
    for (const [method, re, fn] of routes) {
      if (method !== req.method) continue;
      const m = re.exec(url.pathname);
      if (!m) continue;
      try {
        return await fn({ req, url, m, body, raw: Buffer.concat(chunks), send, res, q: Object.fromEntries(url.searchParams), headers: req.headers });
      } catch (err) {
        return send(500, { message: err.message });
      }
    }
    return send(404, { message: `mock: no route for ${req.method} ${url.pathname}` });
  });
}

// ============================ Docker Engine ============================
export function createMockDocker(opts = {}) {
  const state = { containers: new Map(), images: new Map(), networks: new Map(), volumes: new Map(), files: new Map() };

  // ---- host filesystem model: volume data and bind-mount folders (used by docker cp / migration) ----
  const normPath = (p) => posix.normalize(String(p).replace(/\\/g, '/')).replace(/(.)\/+$/, '$1');
  const fsDir = (p, meta = {}) => {
    const k = normPath(p);
    const prev = state.files.get(k);
    if (prev && prev.type === 'dir') Object.assign(prev, meta);
    else state.files.set(k, { type: 'dir', mode: 0o755, uid: 0, gid: 0, ...meta });
  };
  const fsWrite = (p, data, meta = {}) => state.files.set(normPath(p), { type: 'file', mode: 0o644, uid: 0, gid: 0, ...meta, data: Buffer.from(data) });
  const fsChildren = (p) => {
    const pre = `${normPath(p)}/`;
    return [...state.files.keys()].filter((k) => k.startsWith(pre)).sort();
  };
  const fsRemoveTree = (p) => {
    state.files.delete(normPath(p));
    for (const k of fsChildren(p)) state.files.delete(k);
  };
  const volumePath = (name) => `/var/lib/docker/volumes/${name}/_data`;
  /** "src:/dest[:ro]" -> mount; a source without "/" is a named volume. */
  const parseBind = (b) => {
    const m = /^(.*):(\/[^:]*)(?::([a-z,]+))?$/.exec(b);
    if (!m) return null;
    const isVolume = !/[/\\]/.test(m[1]);
    if (isVolume) {
      addVolume(m[1]);
      return { Type: 'volume', Name: m[1], Source: volumePath(m[1]), Destination: m[2], RW: !/\bro\b/.test(m[3] || '') };
    }
    const src = normPath(m[1]);
    if (!state.files.has(src)) fsDir(src);
    return { Type: 'bind', Source: src, Destination: m[2], RW: !/\bro\b/.test(m[3] || '') };
  };

  const addImage = (ref, sizeMb = 50) => {
    const [repo, tag = 'latest'] = ref.split(/:(?=[^/]+$)/);
    const tagRef = `${repo}:${tag}`;
    for (const img of state.images.values()) if (img.RepoTags.includes(tagRef)) return img;
    const img = { Id: `sha256:${hex()}`, RepoTags: [tagRef], RepoDigests: [], Created: nowSec() - 86400 * 3, Size: sizeMb * 1024 * 1024, Containers: 0, Labels: {}, Config: { Env: [IMAGE_PATH_ENV], Cmd: ['sh'], Entrypoint: null, Labels: {}, WorkingDir: '', User: '' } };
    state.images.set(img.Id, img);
    return img;
  };
  const addNetwork = (name, opts = {}) => {
    for (const n of state.networks.values()) if (n.Name === name) return n;
    const idx = state.networks.size + 17;
    const n = {
      Name: name,
      Id: hex(),
      Created: new Date().toISOString(),
      Scope: 'local',
      Driver: opts.driver || 'bridge',
      Internal: false,
      Attachable: false,
      IPAM: { Driver: 'default', Config: name === 'host' || name === 'none' ? [] : [{ Subnet: `172.${idx}.0.0/16`, Gateway: `172.${idx}.0.1` }] },
      Labels: opts.labels || {},
      Containers: {},
    };
    state.networks.set(n.Id, n);
    return n;
  };
  const addVolume = (name, labels = {}) => {
    if (state.volumes.has(name)) return state.volumes.get(name);
    const v = { Name: name, Driver: 'local', Mountpoint: volumePath(name), CreatedAt: new Date().toISOString(), Labels: labels, Scope: 'local', Options: null };
    state.volumes.set(name, v);
    fsDir(v.Mountpoint);
    return v;
  };
  const removeVolume = (name) => {
    state.volumes.delete(name);
    fsRemoveTree(volumePath(name));
  };
  const findNet = (key) => [...state.networks.values()].find((n) => n.Id === key || n.Name === key || n.Id.startsWith(key));
  const findContainer = (key) => {
    const k = String(key).replace(/^\//, '');
    return [...state.containers.values()].find((c) => c.Id === k || c.Name === `/${k}` || c.Id.startsWith(k));
  };
  const findImage = (ref) => [...state.images.values()].find((i) => i.Id === ref || i.RepoTags.some((t) => t === ref || t === `${ref}:latest`));

  function createContainer({ name, image, env = [], labels = {}, ports = [], networks = [], cmd = [], restart = 'unless-stopped', mounts = [] }) {
    const img = findImage(image) || addImage(image);
    const id = hex();
    const nets = {};
    for (const netName of networks.length ? networks : ['bridge']) {
      const n = findNet(netName) || addNetwork(netName);
      const ip = `${n.IPAM.Config[0] ? n.IPAM.Config[0].Subnet.split('.').slice(0, 2).join('.') : '172.17'}.0.${Object.keys(n.Containers).length + 2}`;
      nets[n.Name] = { NetworkID: n.Id, IPAddress: ip, Gateway: '', MacAddress: '02:42:ac:11:00:02', Aliases: [name] };
      n.Containers[id] = { Name: name, IPv4Address: `${ip}/16` };
    }
    const c = {
      Id: id,
      Name: `/${name || id.slice(0, 12)}`,
      Created: new Date().toISOString(),
      Image: img.Id,
      Path: cmd[0] || '/docker-entrypoint.sh',
      Args: cmd.slice(1),
      State: { Status: 'created', Running: false, Paused: false, Restarting: false, ExitCode: 0, StartedAt: '0001-01-01T00:00:00Z', FinishedAt: '0001-01-01T00:00:00Z' },
      Config: { Image: image, Env: [...img.Config.Env, ...env], Labels: labels, Cmd: cmd.length ? cmd : img.Config.Cmd, Entrypoint: null, Hostname: id.slice(0, 12), Tty: false, WorkingDir: '', User: '' },
      HostConfig: { RestartPolicy: { Name: restart }, PortBindings: {}, NetworkMode: networks[0] || 'bridge' },
      NetworkSettings: { Networks: nets, Ports: {} },
      Mounts: mounts.map((m) => ({ RW: true, ...m, Source: m.Source || (m.Type === 'volume' ? `/var/lib/docker/volumes/${m.Name}/_data` : '') })),
      _ports: ports,
    };
    for (const p of ports) c.HostConfig.PortBindings[`${p.PrivatePort}/${p.Type || 'tcp'}`] = p.PublicPort ? [{ HostPort: String(p.PublicPort) }] : null;
    state.containers.set(id, c);
    return c;
  }
  const setState = (c, status) => {
    c.State.Status = status;
    c.State.Running = status === 'running';
    c.State.Paused = status === 'paused';
    if (status === 'running') c.State.StartedAt = new Date().toISOString();
    if (status === 'exited') {
      c.State.FinishedAt = new Date().toISOString();
      c.State.ExitCode = 0;
    }
  };
  const statusText = (c) => {
    if (c.State.Status === 'running') {
      const secs = Math.max(1, Math.floor((Date.now() - Date.parse(c.State.StartedAt)) / 1000));
      return `Up ${secs < 60 ? `${secs} seconds` : secs < 3600 ? `${Math.floor(secs / 60)} minutes` : `${Math.floor(secs / 3600)} hours`}`;
    }
    if (c.State.Status === 'paused') return 'Up (Paused)';
    if (c.State.Status === 'created') return 'Created';
    return `Exited (${c.State.ExitCode}) ${Math.max(1, Math.floor((Date.now() - Date.parse(c.State.FinishedAt || c.Created)) / 60000))} minutes ago`;
  };
  const listView = (c) => ({
    Id: c.Id,
    Names: [c.Name],
    Image: c.Config.Image,
    ImageID: c.Image,
    Command: [c.Path, ...c.Args].join(' '),
    Created: Math.floor(Date.parse(c.Created) / 1000),
    State: c.State.Status,
    Status: statusText(c),
    Ports: c._ports.map((p) => ({ IP: p.PublicPort ? '0.0.0.0' : undefined, PrivatePort: p.PrivatePort, PublicPort: p.PublicPort, Type: p.Type || 'tcp' })),
    Labels: c.Config.Labels,
    HostConfig: { NetworkMode: c.HostConfig.NetworkMode },
    NetworkSettings: { Networks: c.NetworkSettings.Networks },
    Mounts: c.Mounts,
  });
  const removeContainer = (c) => {
    for (const n of state.networks.values()) delete n.Containers[c.Id];
    state.containers.delete(c.Id);
  };
  /** Maps a path inside a container to the host filesystem model (mounts first, then the container rootfs). */
  const resolvePath = (c, p) => {
    const cp = posix.normalize(String(p || '/'));
    let best = null;
    for (const mt of c.Mounts || []) {
      if ((cp === mt.Destination || cp.startsWith(`${mt.Destination}/`)) && (!best || mt.Destination.length > best.Destination.length)) best = mt;
    }
    return best ? normPath(best.Source + cp.slice(best.Destination.length)) : normPath(`/@rootfs/${c.Id}${cp}`);
  };
  const statPath = (hp) => state.files.get(hp) || (fsChildren(hp).length ? { type: 'dir', mode: 0o755, uid: 0, gid: 0 } : null);

  // seed
  ['bridge', 'host', 'none'].forEach((n) => addNetwork(n, { driver: n === 'bridge' ? 'bridge' : n === 'host' ? 'host' : 'null' }));
  addNetwork('tunnel_net');
  addImage('nginx:1.27-alpine', 48);
  addImage('postgres:16-alpine', 245);
  addImage('redis:7-alpine', 41);
  addImage('cloudflare/cloudflared:latest', 63);
  addImage('node:22-alpine', 160);
  addVolume('pgdata', { 'com.docker.compose.project': 'blog' });
  addVolume('uploads');
  fsDir(volumePath('pgdata'), { mode: 0o700, uid: 70, gid: 70 });
  fsWrite(`${volumePath('pgdata')}/PG_VERSION`, '16\n', { mode: 0o600, uid: 70, gid: 70 });
  fsWrite(`${volumePath('pgdata')}/base/1/1259`, crypto.randomBytes(24 * 1024), { mode: 0o600, uid: 70, gid: 70 });
  fsDir('/srv/blog/html');
  fsWrite('/srv/blog/html/index.html', '<h1>My blog</h1>\n');
  const seedCompose = (project, service, image, extra = {}) => {
    const n = addNetwork(`${project}_default`, { labels: { 'com.docker.compose.project': project } });
    const c = createContainer({
      name: `${project}-${service}-1`,
      image,
      labels: { 'com.docker.compose.project': project, 'com.docker.compose.service': service, 'com.docker.compose.container-number': '1', 'com.docker.compose.project.working_dir': `/srv/${project}`, 'com.docker.compose.project.config_files': `/srv/${project}/docker-compose.yml`, ...(extra.labels || {}) },
      networks: [n.Name, ...(extra.networks || [])],
      ports: extra.ports || [],
      env: extra.env || [],
      mounts: extra.mounts || [],
      cmd: extra.cmd || [],
    });
    setState(c, extra.state || 'running');
    c.State.StartedAt = new Date(Date.now() - (extra.ageMin || 180) * 60000).toISOString();
    return c;
  };
  if (opts.seed === 'edge') {
    addImage('grafana/grafana:11.2.0', 410);
    addImage('prom/prometheus:v2.54.1', 270);
    addVolume('grafana-data', { 'com.docker.compose.project': 'monitoring' });
    fsWrite(`${volumePath('grafana-data')}/grafana.db`, crypto.randomBytes(8192), { uid: 472, gid: 0 });
    seedCompose('monitoring', 'grafana', 'grafana/grafana:11.2.0', { ports: [{ PrivatePort: 3000, Type: 'tcp' }], networks: ['tunnel_net'], mounts: [{ Type: 'volume', Name: 'grafana-data', Destination: '/var/lib/grafana' }] });
    seedCompose('monitoring', 'prometheus', 'prom/prometheus:v2.54.1', { ports: [{ PrivatePort: 9090, Type: 'tcp' }] });
  } else {
    seedCompose('blog', 'web', 'nginx:1.27-alpine', {
      ports: [{ PrivatePort: 80, PublicPort: 8081, Type: 'tcp' }],
      networks: ['tunnel_net'],
      env: ['NGINX_HOST=blog.local'],
      mounts: [{ Type: 'bind', Source: '/srv/blog/html', Destination: '/usr/share/nginx/html', RW: false }],
      labels: { 'com.docker.compose.depends_on': 'db:service_started:false' },
    });
    seedCompose('blog', 'db', 'postgres:16-alpine', { env: ['POSTGRES_DB=blog', 'POSTGRES_PASSWORD=s3cr$t'], mounts: [{ Type: 'volume', Name: 'pgdata', Destination: '/var/lib/postgresql/data' }] });
    seedCompose('cache', 'redis', 'redis:7-alpine', { state: 'exited' });
    const cf = createContainer({ name: 'cloudflared-home', image: 'cloudflare/cloudflared:latest', labels: { 'dockelement.managed': 'true' }, networks: ['tunnel_net'], cmd: ['cloudflared', 'tunnel', '--no-autoupdate', 'run'] });
    setState(cf, 'running');
  }

  const logFrames = (c) => {
    const lines = [];
    for (let i = 0; i < 40; i++) {
      const ts = new Date(Date.now() - (40 - i) * 15000).toISOString();
      lines.push([i % 9 === 0 ? 2 : 1, `${ts} ${c.Config.Image.split(':')[0].split('/').pop()}: ${i % 9 === 0 ? 'warn: slow request /api/health took 812ms' : `GET /health 200 ${(Math.random() * 10).toFixed(1)}ms`}\n`]);
    }
    return Buffer.concat(lines.map(([stream, text]) => {
      const payload = Buffer.from(text);
      const head = Buffer.alloc(8);
      head[0] = stream;
      head.writeUInt32BE(payload.length, 4);
      return Buffer.concat([head, payload]);
    }));
  };

  const routes = [
    ['GET', /^\/(v[\d.]+\/)?_ping$/, ({ send }) => send(200, 'OK')],
    ['GET', /^\/(v[\d.]+\/)?version$/, ({ send }) => send(200, { Version: '27.3.1-mock', ApiVersion: '1.47', Os: 'linux', Arch: 'amd64', KernelVersion: '6.8.0-mock' })],
    ['GET', /^\/(v[\d.]+\/)?info$/, ({ send }) => {
      const cs = [...state.containers.values()];
      send(200, {
        Name: opts.name || 'mock-docker-host', ServerVersion: '27.3.1-mock', OperatingSystem: opts.seed === 'edge' ? 'Debian GNU/Linux 12 (mock edge)' : 'Ubuntu 24.04 LTS (mock)', OSType: 'linux', Architecture: 'x86_64',
        NCPU: 8, MemTotal: 16 * 1024 ** 3, Containers: cs.length, ContainersRunning: cs.filter((c) => c.State.Running).length,
        ContainersPaused: cs.filter((c) => c.State.Paused).length, ContainersStopped: cs.filter((c) => !c.State.Running && !c.State.Paused).length,
        Images: state.images.size, Driver: 'overlay2', KernelVersion: '6.8.0-mock',
      });
    }],
    ['GET', /^\/system\/df$/, ({ send }) => send(200, { LayersSize: [...state.images.values()].reduce((a, i) => a + i.Size, 0), Images: [...state.images.values()], Containers: [], Volumes: [...state.volumes.values()].map((v) => ({ ...v, UsageData: { Size: 12 * 1024 * 1024, RefCount: 1 } })) })],
    ['GET', /^\/containers\/json$/, ({ send, q }) => {
      let list = [...state.containers.values()];
      if (q.all !== '1' && q.all !== 'true') list = list.filter((c) => c.State.Running);
      send(200, list.map(listView));
    }],
    ['POST', /^\/containers\/create$/, ({ send, body, q }) => {
      const name = q.name || '';
      if (name && findContainer(name)) return send(409, { message: `Conflict. The container name "/${name}" is already in use.` });
      if (!body.Image) return send(400, { message: 'No image specified' });
      if (!findImage(body.Image)) return send(404, { message: `No such image: ${body.Image}` });
      const ports = Object.keys(body.ExposedPorts || {}).map((k) => {
        const [p, t] = k.split('/');
        const b = (body.HostConfig?.PortBindings || {})[k];
        return { PrivatePort: Number(p), Type: t, PublicPort: b && b[0] ? Number(b[0].HostPort) : undefined };
      });
      const mounts = [];
      for (const b of body.HostConfig?.Binds || []) {
        const mt = parseBind(b);
        if (!mt) return send(400, { message: `invalid volume specification: '${b}'` });
        mounts.push(mt);
      }
      const c = createContainer({ name, image: body.Image, env: body.Env || [], labels: body.Labels || {}, ports, networks: body.HostConfig?.NetworkMode ? [body.HostConfig.NetworkMode] : [], cmd: body.Cmd || [], restart: body.HostConfig?.RestartPolicy?.Name, mounts });
      send(201, { Id: c.Id, Warnings: [] });
    }],
    ['GET', /^\/containers\/([^/]+)\/json$/, ({ m, send }) => {
      const c = findContainer(m[1]);
      if (!c) return send(404, { message: `No such container: ${m[1]}` });
      const { _ports, ...rest } = c;
      return send(200, rest);
    }],
    ['GET', /^\/containers\/([^/]+)\/logs$/, ({ m, send }) => {
      const c = findContainer(m[1]);
      if (!c) return send(404, { message: `No such container: ${m[1]}` });
      return send(200, logFrames(c));
    }],
    ['GET', /^\/containers\/([^/]+)\/stats$/, ({ m, send }) => {
      const c = findContainer(m[1]);
      if (!c) return send(404, { message: 'No such container' });
      const usage = c.State.Running ? Math.floor(Math.random() * 200 + 20) * 1024 * 1024 : 0;
      return send(200, {
        read: new Date().toISOString(),
        cpu_stats: { cpu_usage: { total_usage: 500000000 + Math.floor(Math.random() * 1e8) }, system_cpu_usage: 1e12, online_cpus: 8 },
        precpu_stats: { cpu_usage: { total_usage: 500000000 }, system_cpu_usage: 1e12 - 1e10 },
        memory_stats: { usage: usage, limit: 16 * 1024 ** 3, stats: { inactive_file: 0 } },
        networks: { eth0: { rx_bytes: 15_400_000, tx_bytes: 9_200_000 } },
      });
    }],
    ['GET', /^\/containers\/([^/]+)\/top$/, ({ send }) => send(200, { Titles: ['PID', 'USER', 'COMMAND'], Processes: [['1', 'root', 'nginx: master process'], ['29', 'nginx', 'nginx: worker process']] })],
    ['POST', /^\/containers\/([^/]+)\/(start|stop|restart|kill|pause|unpause)$/, ({ m, send }) => {
      const c = findContainer(m[1]);
      if (!c) return send(404, { message: `No such container: ${m[1]}` });
      const action = m[2];
      if (action === 'start' && c.State.Running) return send(304);
      const next = { start: 'running', stop: 'exited', restart: 'running', kill: 'exited', pause: 'paused', unpause: 'running' }[action];
      setState(c, next);
      return send(204);
    }],
    ['DELETE', /^\/containers\/([^/]+)$/, ({ m, send, q }) => {
      const c = findContainer(m[1]);
      if (!c) return send(404, { message: `No such container: ${m[1]}` });
      if (c.State.Running && q.force !== 'true' && q.force !== '1') return send(409, { message: 'You cannot remove a running container. Stop the container before attempting removal or force remove' });
      removeContainer(c);
      return send(204);
    }],
    ['POST', /^\/containers\/prune$/, ({ send }) => {
      const del = [...state.containers.values()].filter((c) => !c.State.Running);
      del.forEach(removeContainer);
      send(200, { ContainersDeleted: del.map((c) => c.Id), SpaceReclaimed: 0 });
    }],
    ['GET', /^\/images\/json$/, ({ send }) => {
      const used = new Map();
      for (const c of state.containers.values()) used.set(c.Config.Image, (used.get(c.Config.Image) || 0) + 1);
      send(200, [...state.images.values()].map((i) => ({ ...i, Containers: i.RepoTags.reduce((a, t) => a + (used.get(t) || used.get(t.replace(/:latest$/, '')) || 0), 0) })));
    }],
    ['GET', /^\/images\/(.+)\/json$/, ({ m, send }) => {
      const key = decodeURIComponent(m[1]);
      const img = [...state.images.values()].find((i) => i.Id === key || i.RepoTags.includes(key) || i.RepoTags.includes(`$\{key}:latest`));
      return img ? send(200, img) : send(404, { message: `No such image: ${key}` });
    }],
    ['POST', /^\/images\/create$/, ({ send, q }) => {
      if (/doesnotexist/.test(q.fromImage)) return send(404, { message: `pull access denied for ${q.fromImage}, repository does not exist` });
      addImage(`${q.fromImage}:${q.tag || 'latest'}`, 30 + Math.floor(Math.random() * 100));
      res200Stream(send, [{ status: `Pulling from ${q.fromImage}`, id: q.tag || 'latest' }, { status: 'Pull complete', id: hex(12) }, { status: `Digest: sha256:${hex()}` }, { status: `Status: Downloaded newer image for ${q.fromImage}:${q.tag || 'latest'}` }]);
    }],
    ['DELETE', /^\/images\/(.+)$/, ({ m, send, q }) => {
      const key = decodeURIComponent(m[1]);
      const img = [...state.images.values()].find((i) => i.Id === key || i.Id.replace('sha256:', '').startsWith(key.replace('sha256:', '')) || i.RepoTags.includes(key));
      if (!img) return send(404, { message: `No such image: ${key}` });
      const inUse = [...state.containers.values()].some((c) => img.RepoTags.includes(c.Config.Image) || img.RepoTags.includes(`${c.Config.Image}:latest`));
      if (inUse && q.force !== 'true') return send(409, { message: `conflict: unable to delete ${img.Id.slice(7, 19)} - image is being used by a container` });
      state.images.delete(img.Id);
      return send(200, [{ Untagged: img.RepoTags[0] }, { Deleted: img.Id }]);
    }],
    ['POST', /^\/images\/prune$/, ({ send }) => send(200, { ImagesDeleted: [], SpaceReclaimed: 0 })],
    ['GET', /^\/networks$/, ({ send }) => send(200, [...state.networks.values()])],
    ['GET', /^\/networks\/([^/]+)$/, ({ m, send }) => {
      const n = findNet(m[1]);
      return n ? send(200, n) : send(404, { message: `network ${m[1]} not found` });
    }],
    ['POST', /^\/networks\/create$/, ({ body, send }) => {
      if (!body || !body.Name) return send(400, { message: 'name is required' });
      if (findNet(body.Name)) return send(409, { message: `network with name ${body.Name} already exists` });
      const n = addNetwork(body.Name, { driver: body.Driver, labels: body.Labels });
      if (body.Internal) n.Internal = true;
      if (body.Attachable) n.Attachable = true;
      if (body.IPAM && body.IPAM.Config && body.IPAM.Config[0]) n.IPAM.Config = body.IPAM.Config;
      return send(201, { Id: n.Id, Warning: '' });
    }],
    ['DELETE', /^\/networks\/([^/]+)$/, ({ m, send }) => {
      const n = findNet(m[1]);
      if (!n) return send(404, { message: `network ${m[1]} not found` });
      if (['bridge', 'host', 'none'].includes(n.Name)) return send(403, { message: `${n.Name} is a pre-defined network and cannot be removed` });
      if (Object.keys(n.Containers).length) return send(403, { message: `error while removing network: network ${n.Name} has active endpoints` });
      state.networks.delete(n.Id);
      return send(204);
    }],
    ['POST', /^\/networks\/([^/]+)\/(connect|disconnect)$/, ({ m, body, send }) => {
      const n = findNet(m[1]);
      const c = body && findContainer(body.Container);
      if (!n || !c) return send(404, { message: 'not found' });
      if (m[2] === 'connect') {
        n.Containers[c.Id] = { Name: c.Name.slice(1), IPv4Address: '172.30.0.9/16' };
        c.NetworkSettings.Networks[n.Name] = { NetworkID: n.Id, IPAddress: '172.30.0.9' };
      } else {
        delete n.Containers[c.Id];
        delete c.NetworkSettings.Networks[n.Name];
      }
      return send(200);
    }],
    ['POST', /^\/networks\/prune$/, ({ send }) => send(200, { NetworksDeleted: [] })],
    ['GET', /^\/volumes$/, ({ send }) => send(200, { Volumes: [...state.volumes.values()], Warnings: [] })],
    ['GET', /^\/volumes\/([^/]+)$/, ({ m, send }) => {
      const v = state.volumes.get(m[1]);
      return v ? send(200, v) : send(404, { message: `get ${m[1]}: no such volume` });
    }],
    ['POST', /^\/volumes\/create$/, ({ body, send }) => {
      const name = (body && body.Name) || hex();
      return send(201, addVolume(name, (body && body.Labels) || {}));
    }],
    ['DELETE', /^\/volumes\/([^/]+)$/, ({ m, send }) => {
      if (!state.volumes.has(m[1])) return send(404, { message: `get ${m[1]}: no such volume` });
      const inUse = [...state.containers.values()].some((c) => (c.Mounts || []).some((mt) => mt.Name === m[1]));
      if (inUse) return send(409, { message: `remove ${m[1]}: volume is in use` });
      removeVolume(m[1]);
      return send(204);
    }],
    ['POST', /^\/volumes\/prune$/, ({ send }) => send(200, { VolumesDeleted: [], SpaceReclaimed: 0 })],

    // ---- docker cp (archive) against the host filesystem model ----
    ['HEAD', /^\/containers\/([^/]+)\/archive$/, ({ m, q, send }) => {
      const c = findContainer(m[1]);
      const hp = c && resolvePath(c, q.path);
      const st = hp && statPath(hp);
      if (!st) return send(404);
      const stat = { name: posix.basename(q.path), size: st.type === 'file' ? st.data.length : 4096, mode: (st.type === 'dir' ? 2147483648 : 0) + st.mode, mtime: new Date().toISOString(), linkTarget: '' };
      return send(200, undefined, { 'X-Docker-Container-Path-Stat': Buffer.from(JSON.stringify(stat)).toString('base64') });
    }],
    ['GET', /^\/containers\/([^/]+)\/archive$/, ({ m, q, res }) => {
      const c = findContainer(m[1]);
      const hp = c && resolvePath(c, q.path);
      const st = hp && statPath(hp);
      if (!st) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: `Could not find the file ${q.path} in container ${m[1]}` }));
      }
      const base = posix.basename(q.path);
      const entries = [{ name: base, ...st }];
      if (st.type === 'dir') for (const k of fsChildren(hp)) entries.push({ name: base + k.slice(hp.length), ...state.files.get(k) });
      res.writeHead(200, { 'Content-Type': 'application/x-tar' });
      const tar = buildTar(entries);
      if (state.faults && state.faults.get === 'corrupt') tar[0] ^= 0xff;
      return res.end(tar);
    }],
    ['PUT', /^\/containers\/([^/]+)\/archive$/, ({ m, q, raw, send }) => {
      const c = findContainer(m[1]);
      if (!c) return send(404, { message: `No such container: ${m[1]}` });
      let entries;
      try {
        entries = parseTar(raw);
      } catch (err) {
        return send(400, { message: err.message });
      }
      // test hooks: simulate a full disk or silent corruption on the target
      if (state.faults && state.faults.put === 'fail') return send(500, { message: 'write /var/lib/docker: no space left on device' });
      if (state.faults && state.faults.put === 'corrupt') {
        const f = entries.find((e) => e.type === 'file' && e.data.length);
        if (f) f.data[0] ^= 0xff;
      }
      for (const e of entries) {
        const hp = resolvePath(c, posix.join(q.path, e.name));
        const meta = { mode: e.mode, uid: e.uid, gid: e.gid };
        if (e.type === 'dir') fsDir(hp, meta);
        else if (e.type === 'symlink') state.files.set(normPath(hp), { type: 'symlink', link: e.link, ...meta });
        else fsWrite(hp, e.data, meta);
      }
      return send(200);
    }],

    // ---- used by scripts/mock-docker-cli.mjs to emulate `docker compose` ----
    ['POST', /^\/_mock\/compose$/, ({ body, send }) => {
      const { project, action, services = {}, removeVolumes, noStart } = body;
      const topVolumes = body.volumes || {};
      const projectDir = normPath(body.projectDir || '/');
      const volumeMounts = (s, existing) => (s.volumes || []).map((v) => {
        let src;
        let dst;
        let ro = false;
        let type;
        if (typeof v === 'string') {
          const parts = v.split(':');
          if (parts.length === 1) dst = parts[0];
          else [src, dst] = parts;
          ro = parts[2] === 'ro';
        } else ({ source: src, target: dst, read_only: ro, type } = v);
        if (!src) {
          const prev = existing && existing.Mounts.find((x) => x.Type === 'volume' && x.Destination === dst);
          const name = prev ? prev.Name : hex();
          addVolume(name, { 'com.docker.volume.anonymous': '' });
          return { Type: 'volume', Name: name, Source: volumePath(name), Destination: dst, RW: true };
        }
        if (type === 'bind' || /^[./~]/.test(src)) {
          const hp = src.startsWith('/') ? normPath(src) : normPath(posix.join(projectDir, src));
          // like Docker: a missing folder inside the project directory starts empty and is created on the host
          if (hp.startsWith(`${projectDir}/`) && !nodeFs.existsSync(hp)) {
            fsRemoveTree(hp);
            nodeFs.mkdirSync(hp, { recursive: true });
          }
          if (!statPath(hp)) fsDir(hp);
          return { Type: 'bind', Source: hp, Destination: dst, RW: !ro };
        }
        const def = topVolumes[src] || {};
        const name = def.name || (def.external ? src : `${project}_${src}`);
        if (def.external && !state.volumes.has(name)) throw new Error(`external volume "${name}" not found`);
        addVolume(name, def.external ? {} : { 'com.docker.compose.project': project, 'com.docker.compose.volume': src });
        return { Type: 'volume', Name: name, Source: volumePath(name), Destination: dst, RW: !ro };
      });
      const owned = [...state.containers.values()].filter((c) => c.Config.Labels['com.docker.compose.project'] === project);
      const out = [];
      if (action === 'up') {
        const def = addNetwork(`${project}_default`, { labels: { 'com.docker.compose.project': project } });
        for (const c of owned) if (!services[c.Config.Labels['com.docker.compose.service']]) removeContainer(c);
        for (const [svcName, s] of Object.entries(services)) {
          const name = s.container_name || `${project}-${svcName}-1`;
          const existing = findContainer(name);
          const mounts = volumeMounts(s, existing);
          if (existing) removeContainer(existing);
          const image = s.image || `${project}-${svcName}:latest`;
          if (s.image && /doesnotexist/.test(s.image)) return send(500, { message: `pull access denied for ${s.image}` });
          addImage(image);
          let nets = [def.Name];
          if (s.networks) {
            const keys = Array.isArray(s.networks) ? s.networks : Object.keys(s.networks);
            nets = keys.map((k) => (k === 'default' ? def.Name : (body.externalNetworks || {})[k] || `${project}_${k}`));
          }
          for (const n of nets) if (!findNet(n)) addNetwork(n, { labels: { 'com.docker.compose.project': project } });
          const ports = (s.ports || []).map((p) => {
            const parts = String(p).split(':');
            const [cp, t = 'tcp'] = parts[parts.length - 1].split('/');
            return { PrivatePort: Number(cp), PublicPort: parts.length > 1 ? Number(parts[parts.length - 2]) : undefined, Type: t };
          });
          const env = Array.isArray(s.environment) ? s.environment : Object.entries(s.environment || {}).map(([k, v]) => `${k}=${v}`);
          const c = createContainer({
            name,
            image,
            env,
            ports,
            networks: nets,
            mounts,
            labels: { ...(s.labels || {}), 'com.docker.compose.project': project, 'com.docker.compose.service': svcName, 'com.docker.compose.container-number': '1', 'com.docker.compose.project.config_files': body.configFiles || '' },
          });
          if (!noStart) setState(c, 'running');
          out.push(` Container ${name}  ${noStart ? 'Created' : 'Started'}`);
        }
      } else if (['stop', 'start', 'restart'].includes(action)) {
        for (const c of owned) {
          setState(c, action === 'stop' ? 'exited' : 'running');
          out.push(` Container ${c.Name.slice(1)}  ${action === 'stop' ? 'Stopped' : 'Started'}`);
        }
      } else if (action === 'down') {
        for (const c of owned) {
          removeContainer(c);
          out.push(` Container ${c.Name.slice(1)}  Removed`);
        }
        for (const n of [...state.networks.values()]) if (n.Labels['com.docker.compose.project'] === project) state.networks.delete(n.Id);
        if (removeVolumes) {
          const anon = owned.flatMap((c) => c.Mounts.filter((x) => x.Type === 'volume' && state.volumes.get(x.Name)?.Labels['com.docker.volume.anonymous'] !== undefined).map((x) => x.Name));
          for (const [k, v] of [...state.volumes]) if (v.Labels['com.docker.compose.project'] === project || anon.includes(k)) removeVolume(k);
        }
      }
      return send(200, { output: out });
    }],
  ];
  return { server: jsonServer(routes), state, fs: { write: fsWrite, dir: fsDir, read: (p) => state.files.get(normPath(p)), list: (p) => fsChildren(p) } };
}

function res200Stream(send, objs) {
  send(200, Buffer.from(objs.map((o) => JSON.stringify(o)).join('\n')));
}

function parseTar(buf) {
  const out = [];
  let off = 0;
  let pax = {};
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (o, l) => {
      const s = h.subarray(o, o + l);
      const i = s.indexOf(0);
      return s.subarray(0, i < 0 ? l : i).toString('utf8');
    };
    const num = (o, l) => parseInt(str(o, l).trim() || '0', 8);
    const size = num(124, 12);
    const type = String.fromCharCode(h[156]);
    const data = buf.subarray(off + 512, off + 512 + size);
    if (data.length < size) throw new Error('unexpected EOF in archive');
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      pax = Object.fromEntries(data.toString('utf8').split('\n').filter(Boolean).map((r) => r.slice(r.indexOf(' ') + 1)).map((r) => [r.slice(0, r.indexOf('=')), r.slice(r.indexOf('=') + 1)]));
      continue;
    }
    const prefix = str(345, 155);
    const name = (pax.path || (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100))).replace(/\/+$/, '');
    out.push({ name, type: type === '5' ? 'dir' : type === '2' ? 'symlink' : 'file', mode: num(100, 8), uid: num(108, 8), gid: num(116, 8), link: pax.linkpath || str(157, 100), data: Buffer.from(data) });
    pax = {};
  }
  return out;
}

// ============================ GitHub ============================
export function createMockGithub() {
  const repos = {
    'demo-user/homelab': {
      private: true,
      branches: { main: hex(40), dev: hex(40) },
      files: {
        'docker-compose.yml': 'services:\n  app:\n    image: nginx:1.27-alpine\n    ports:\n      - "8080:80"\n  cache:\n    image: redis:7-alpine\n',
        'apps/whoami/compose.yaml': 'services:\n  whoami:\n    image: traefik/whoami:latest\n',
        'README.md': '# homelab\n',
      },
    },
    'demo-user/blog': {
      private: false,
      branches: { main: hex(40) },
      files: { 'compose.yml': 'services:\n  ghost:\n    image: ghost:5-alpine\n    environment:\n      url: https://blog.example.com\n', 'README.md': '# blog\n' },
    },
    'acme-org/api-service': {
      private: true,
      branches: { main: hex(40), release: hex(40) },
      files: { 'deploy/docker-compose.yml': 'services:\n  api:\n    image: node:22-alpine\n    command: ["node", "-e", "require(\'http\').createServer((q,s)=>s.end(\'ok\')).listen(3000)"]\n', 'package.json': '{}' },
    },
  };
  const tokenOk = (h) => /^Bearer (ghp_|github_pat_|gho_)/.test(h.authorization || '');
  const login = 'demo-user';
  const repoInfo = (full, r) => ({
    id: Math.abs(hashCode(full)),
    full_name: full,
    name: full.split('/')[1],
    owner: { login: full.split('/')[0] },
    private: r.private,
    default_branch: 'main',
    description: `Mock repository ${full}`,
    updated_at: new Date(Date.now() - Math.abs(hashCode(full)) % 1e9).toISOString(),
    clone_url: `https://github.com/${full}.git`,
    html_url: `https://github.com/${full}`,
    language: 'Dockerfile',
  });
  const guard = (headers, send) => {
    if (!tokenOk(headers)) {
      send(401, { message: 'Bad credentials' });
      return false;
    }
    return true;
  };
  const routes = [
    ['GET', /^\/user$/, ({ headers, send }) => guard(headers, send) && send(200, { login, id: 1, avatar_url: '', name: 'Demo User' })],
    ['GET', /^\/user\/repos$/, ({ headers, send, q }) => guard(headers, send) && send(200, Number(q.page || 1) > 1 ? [] : Object.entries(repos).map(([k, r]) => repoInfo(k, r)))],
    ['GET', /^\/repos\/([^/]+\/[^/]+)\/branches$/, ({ headers, send, m }) => {
      if (!guard(headers, send)) return;
      const r = repos[m[1]];
      if (!r) return send(404, { message: 'Not Found' });
      send(200, Object.entries(r.branches).map(([name, sha]) => ({ name, commit: { sha } })));
    }],
    ['GET', /^\/repos\/([^/]+\/[^/]+)\/git\/trees\/(.+)$/, ({ headers, send, m }) => {
      if (!guard(headers, send)) return;
      const r = repos[m[1]];
      if (!r) return send(404, { message: 'Not Found' });
      const dirs = new Set();
      for (const f of Object.keys(r.files)) {
        const parts = f.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
      }
      send(200, { truncated: false, tree: [...[...dirs].map((d) => ({ path: d, type: 'tree' })), ...Object.entries(r.files).map(([p, c]) => ({ path: p, type: 'blob', size: c.length }))] });
    }],
    ['GET', /^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/, ({ headers, send, m }) => {
      if (!guard(headers, send)) return;
      const r = repos[m[1]];
      const p = decodeURIComponent(m[2]);
      if (!r || !r.files[p]) return send(404, { message: 'Not Found' });
      send(200, { type: 'file', path: p, size: r.files[p].length, content: Buffer.from(r.files[p]).toString('base64') });
    }],
    // used by scripts/mock-git.mjs
    ['GET', /^\/_mock\/git\/([^/]+\/[^/]+?)(\.git)?$/, ({ send, m, q }) => {
      const r = repos[m[1]];
      if (!r) return send(404, { message: 'repository not found' });
      const sha = r.branches[q.branch];
      if (!sha) return send(404, { message: `branch ${q.branch} not found` });
      send(200, { sha, files: r.files });
    }],
    ['POST', /^\/_mock\/push\/([^/]+\/[^/]+)$/, ({ send, m, body }) => {
      const r = repos[m[1]];
      r.branches[body.branch || 'main'] = hex(40);
      if (body.files) Object.assign(r.files, body.files);
      send(200, { sha: r.branches[body.branch || 'main'] });
    }],
  ];
  return { server: jsonServer(routes), repos };
}

function hashCode(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h;
}

// ============================ Cloudflare ============================
export function createMockCloudflare() {
  const accountId = '0123456789abcdef0123456789abcdef';
  const zones = [
    { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'example.com', status: 'active' },
    { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'homelab.dev', status: 'active' },
  ];
  const tunnels = new Map();
  const configs = new Map();
  const dns = [];
  const mkTunnel = (name, healthy = true) => {
    const id = crypto.randomUUID();
    const clientId = crypto.randomUUID();
    const openedAt = new Date(Date.now() - 3 * 3600000).toISOString();
    tunnels.set(id, { id, name, status: healthy ? 'healthy' : 'inactive', created_at: new Date().toISOString(), connections: healthy ? [{ id: crypto.randomUUID(), client_id: clientId, client_version: '2026.11.1', origin_ip: '203.0.113.10', colo_name: 'NRT', opened_at: openedAt, is_pending_reconnect: false }, { id: crypto.randomUUID(), client_id: clientId, client_version: '2026.11.1', origin_ip: '203.0.113.10', colo_name: 'KIX', opened_at: openedAt, is_pending_reconnect: false }] : [], config_src: 'cloudflare' });
    configs.set(id, { ingress: [{ service: 'http_status:404' }] });
    return tunnels.get(id);
  };
  const home = mkTunnel('home');
  configs.set(home.id, { ingress: [{ hostname: 'blog.example.com', service: 'http://blog-web-1:80', originRequest: {} }, { service: 'http_status:404' }] });
  dns.push({ id: crypto.randomUUID().replace(/-/g, ''), zone_id: zones[0].id, type: 'CNAME', name: 'blog.example.com', content: `${home.id}.cfargotunnel.com`, proxied: true });
  mkTunnel('staging', false);

  const ok = (send, result, status = 200) => send(status, { success: true, errors: [], messages: [], result });
  const fail = (send, status, message) => send(status, { success: false, errors: [{ code: status, message }], result: null });
  // Tokens containing "readonly" lack every write permission, "nodns" lacks DNS edit (like real scoped API tokens).
  const guard = (headers, send, write) => {
    const auth = headers.authorization || '';
    const tokenOk = /^Bearer .{20,}$/.test(auth) && !/invalid/.test(auth);
    if (!tokenOk) {
      fail(send, 401, 'Invalid API Token');
      return false;
    }
    if (write && (/readonly/.test(auth) || (write === 'dns' && /nodns/.test(auth)))) {
      send(403, { success: false, errors: [{ code: 10000, message: write === 'tunnel' ? 'PUT method not allowed for the api_token authentication scheme' : 'Authentication error' }], messages: [], result: null });
      return false;
    }
    return true;
  };
  const routes = [
    ['GET', /^\/user\/tokens\/verify$/, ({ headers, send }) => guard(headers, send) && ok(send, { id: 'tok', status: 'active' })],
    ['GET', /^\/accounts$/, ({ headers, send }) => guard(headers, send) && ok(send, [{ id: accountId, name: 'Demo Account' }])],
    ['GET', /^\/zones$/, ({ headers, send, q }) => guard(headers, send) && ok(send, zones.filter((z) => !q.name || z.name === q.name))],
    ['GET', /^\/accounts\/([^/]+)\/cfd_tunnel$/, ({ headers, send }) => guard(headers, send) && ok(send, [...tunnels.values()])],
    ['POST', /^\/accounts\/([^/]+)\/cfd_tunnel$/, ({ headers, send, body }) => guard(headers, send, 'tunnel') && ok(send, mkTunnel(body.name, false))],
    ['DELETE', /^\/accounts\/([^/]+)\/cfd_tunnel\/([^/]+)$/, ({ headers, send, m }) => {
      if (!guard(headers, send, 'tunnel')) return;
      if (!tunnels.has(m[2])) return fail(send, 404, 'Tunnel not found');
      tunnels.delete(m[2]);
      ok(send, { id: m[2] });
    }],
    ['GET', /^\/accounts\/([^/]+)\/cfd_tunnel\/([^/]+)\/token$/, ({ headers, send, m }) => guard(headers, send) && ok(send, Buffer.from(JSON.stringify({ a: accountId, t: m[2], s: 'mock' })).toString('base64'))],
    ['GET', /^\/accounts\/([^/]+)\/cfd_tunnel\/([^/]+)\/configurations$/, ({ headers, send, m }) => {
      if (!guard(headers, send)) return;
      if (!tunnels.has(m[2])) return fail(send, 404, 'Tunnel not found');
      ok(send, { tunnel_id: m[2], config: configs.get(m[2]) });
    }],
    ['PUT', /^\/accounts\/([^/]+)\/cfd_tunnel\/([^/]+)\/configurations$/, ({ headers, send, m, body }) => {
      if (!guard(headers, send, 'tunnel')) return;
      if (!tunnels.has(m[2])) return fail(send, 404, 'Tunnel not found');
      const ing = body.config.ingress || [];
      if (!ing.length || ing[ing.length - 1].hostname) return fail(send, 400, 'The last ingress rule must match all URLs');
      configs.set(m[2], body.config);
      ok(send, { tunnel_id: m[2], config: body.config });
    }],
    ['GET', /^\/zones\/([^/]+)\/dns_records$/, ({ headers, send, m, q }) => guard(headers, send) && ok(send, dns.filter((r) => r.zone_id === m[1] && (!q.name || r.name === q.name)))],
    ['POST', /^\/zones\/([^/]+)\/dns_records$/, ({ headers, send, m, body }) => {
      if (!guard(headers, send, 'dns')) return;
      if (!body || !body.type || !body.name || !body.content) return fail(send, 400, 'DNS record type, name and content are required.');
      const r = { id: crypto.randomUUID().replace(/-/g, ''), zone_id: m[1], ...body };
      dns.push(r);
      ok(send, r);
    }],
    ['PUT', /^\/zones\/([^/]+)\/dns_records\/([^/]+)$/, ({ headers, send, m, body }) => {
      if (!guard(headers, send, 'dns')) return;
      const r = dns.find((x) => x.id === m[2]);
      if (!r) return fail(send, 404, 'Record not found');
      Object.assign(r, body);
      ok(send, r);
    }],
    ['DELETE', /^\/zones\/([^/]+)\/dns_records\/([^/]+)$/, ({ headers, send, m }) => {
      if (!guard(headers, send, 'dns')) return;
      const i = dns.findIndex((x) => x.id === m[2]);
      if (i >= 0) dns.splice(i, 1);
      ok(send, { id: m[2] });
    }],
  ];
  return { server: jsonServer(routes), tunnels, configs, dns, accountId, zones };
}

export function listen(server, port = 0) {
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port)));
}
