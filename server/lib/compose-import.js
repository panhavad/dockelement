import YAML from 'yaml';

/*
 * Rebuilds a Compose file from the running containers of a compose project
 * (`docker inspect` data). Used to adopt projects that were deployed outside
 * DockElement (CLI, NAS UIs, Portainer, ...). Works for every environment
 * because it only needs the Docker API, never the original files.
 */

const L = {
  project: 'com.docker.compose.project',
  service: 'com.docker.compose.service',
  number: 'com.docker.compose.container-number',
  oneoff: 'com.docker.compose.oneoff',
  dependsOn: 'com.docker.compose.depends_on',
  configFiles: 'com.docker.compose.project.config_files',
  workingDir: 'com.docker.compose.project.working_dir',
};

export const composeProjectOf = (labels) => (labels || {})[L.project] || '';
export const isOneOff = (labels) => /^true$/i.test((labels || {})[L.oneoff] || '');

const esc = (v) => String(v).replace(/\$/g, '$$$$');
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const keyName = (s) => String(s).replace(/[^a-zA-Z0-9_.-]/g, '_');
const nonEmpty = (o) => o && Object.keys(o).length > 0;

function duration(ns) {
  if (!ns) return undefined;
  const ms = Math.round(ns / 1e6);
  return ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;
}

/** Original compose location recorded by Docker Compose, if any. */
export function projectSourceInfo(containers) {
  for (const c of containers) {
    const labels = (c.Config && c.Config.Labels) || c.Labels || {};
    if (labels[L.configFiles] || labels[L.workingDir]) return { configFiles: labels[L.configFiles] || '', workingDir: labels[L.workingDir] || '' };
  }
  return { configFiles: '', workingDir: '' };
}

function serviceDef(project, svcName, list, all, images, groups, topNets, topVols, warnings) {
  const c = list[0];
  const cfg = c.Config || {};
  const hc = c.HostConfig || {};
  const labels = cfg.Labels || {};
  const ic = (images[c.Image] && images[c.Image].Config) || {};
  const s = { image: cfg.Image || c.Image };

  const name = String(c.Name || '').replace(/^\//, '');
  const num = labels[L.number] || '1';
  if (list.length === 1 && name && name !== `${project}-${svcName}-${num}` && name !== `${project}_${svcName}_${num}`) s.container_name = name;
  if (list.length > 1) s.scale = list.length;

  const rp = hc.RestartPolicy || {};
  if (rp.Name && rp.Name !== 'no') s.restart = rp.Name === 'on-failure' && rp.MaximumRetryCount ? `on-failure:${rp.MaximumRetryCount}` : rp.Name;
  if (cfg.Entrypoint && !same(cfg.Entrypoint, ic.Entrypoint)) s.entrypoint = cfg.Entrypoint.map(esc);
  if (cfg.Cmd && !same(cfg.Cmd, ic.Cmd)) s.command = cfg.Cmd.map(esc);
  if (cfg.User && cfg.User !== (ic.User || '')) s.user = cfg.User;
  if (cfg.WorkingDir && cfg.WorkingDir !== (ic.WorkingDir || '')) s.working_dir = cfg.WorkingDir;

  const imageEnv = new Set(ic.Env || []);
  const env = {};
  for (const e of cfg.Env || []) {
    if (imageEnv.has(e)) continue;
    const i = e.indexOf('=');
    env[i < 0 ? e : e.slice(0, i)] = i < 0 ? '' : esc(e.slice(i + 1));
  }
  if (nonEmpty(env)) s.environment = env;

  const mode = hc.NetworkMode || 'default';
  let ownNetworking = true;
  if (mode === 'host' || mode === 'none') {
    s.network_mode = mode;
    ownNetworking = false;
  } else if (mode.startsWith('container:')) {
    const target = mode.slice('container:'.length);
    const peer = all.find((x) => x.Id === target || x.Id.startsWith(target) || x.Name === `/${target}`);
    const peerLabels = (peer && peer.Config && peer.Config.Labels) || {};
    s.network_mode = peer && composeProjectOf(peerLabels) === project && peerLabels[L.service] ? `service:${peerLabels[L.service]}` : `container:${peer ? peer.Name.replace(/^\//, '') : target}`;
    ownNetworking = false;
  }

  if (ownNetworking) {
    if (cfg.Hostname && cfg.Hostname !== String(c.Id || '').slice(0, 12)) s.hostname = cfg.Hostname;
    if (cfg.Domainname) s.domainname = cfg.Domainname;
    const ports = [];
    for (const [key, binds] of Object.entries(hc.PortBindings || {})) {
      const [cport, proto] = key.split('/');
      const suffix = proto && proto !== 'tcp' ? `/${proto}` : '';
      if (!binds || !binds.length) {
        ports.push(`${cport}${suffix}`);
        continue;
      }
      for (const b of binds) {
        const ip = b.HostIp && b.HostIp !== '0.0.0.0' && b.HostIp !== '::' ? `${b.HostIp.includes(':') ? `[${b.HostIp}]` : b.HostIp}:` : '';
        ports.push(b.HostPort ? `${ip}${b.HostPort}:${cport}${suffix}` : `${cport}${suffix}`);
      }
    }
    if (ports.length) s.ports = [...new Set(ports)];

    const nets = {};
    for (const [netName, ep] of Object.entries((c.NetworkSettings && c.NetworkSettings.Networks) || {})) {
      if (netName === 'bridge') {
        if (Object.keys(c.NetworkSettings.Networks).length > 1) warnings.push(`Service "${svcName}" is attached to the default "bridge" network and other networks; it was moved to the project network.`);
        else s.network_mode = 'bridge';
        continue;
      }
      let key;
      if (netName === `${project}_default`) key = 'default';
      else if (netName.startsWith(`${project}_`)) {
        key = netName.slice(project.length + 1);
        topNets[key] = topNets[key] || {};
      } else {
        key = keyName(netName);
        topNets[key] = { external: true, name: netName };
      }
      const ip = ep && ep.IPAMConfig && ep.IPAMConfig.IPv4Address;
      nets[key] = ip ? { ipv4_address: ip } : {};
    }
    const keys = Object.keys(nets);
    if (!s.network_mode && keys.length && !(keys.length === 1 && keys[0] === 'default' && !nonEmpty(nets.default))) {
      s.networks = keys.every((k) => !nonEmpty(nets[k])) ? keys : nets;
    }
  }

  const volumes = [];
  const tmpfs = new Set(Object.keys(hc.Tmpfs || {}));
  for (const m of c.Mounts || []) {
    const ro = m.RW === false ? ':ro' : '';
    if (m.Type === 'bind') volumes.push(`${esc(m.Source)}:${m.Destination}${ro}`);
    else if (m.Type === 'volume') {
      if (/^[0-9a-f]{64}$/.test(m.Name || '')) {
        if (!(ic.Volumes && ic.Volumes[m.Destination])) volumes.push(m.Destination);
        continue;
      }
      let key;
      if (m.Name.startsWith(`${project}_`)) {
        key = m.Name.slice(project.length + 1);
        topVols[key] = topVols[key] || {};
      } else {
        key = keyName(m.Name);
        topVols[key] = { external: true, name: m.Name };
      }
      volumes.push(`${key}:${m.Destination}${ro}`);
    } else if (m.Type === 'tmpfs') tmpfs.add(m.Destination);
  }
  if (volumes.length) s.volumes = volumes;
  if (tmpfs.size) s.tmpfs = [...tmpfs];

  if (hc.Privileged) s.privileged = true;
  if (hc.Init) s.init = true;
  if (hc.CapAdd && hc.CapAdd.length) s.cap_add = hc.CapAdd;
  if (hc.CapDrop && hc.CapDrop.length) s.cap_drop = hc.CapDrop;
  if (hc.Devices && hc.Devices.length) s.devices = hc.Devices.map((d) => `${d.PathOnHost}:${d.PathInContainer}${d.CgroupPermissions && d.CgroupPermissions !== 'rwm' ? `:${d.CgroupPermissions}` : ''}`);
  if (hc.ExtraHosts && hc.ExtraHosts.length) s.extra_hosts = hc.ExtraHosts;
  if (hc.Dns && hc.Dns.length) s.dns = hc.Dns;
  if (hc.SecurityOpt && hc.SecurityOpt.length) s.security_opt = hc.SecurityOpt;
  if (hc.GroupAdd && hc.GroupAdd.length) s.group_add = hc.GroupAdd;
  if (nonEmpty(hc.Sysctls)) s.sysctls = hc.Sysctls;
  if (hc.ShmSize && hc.ShmSize !== 64 * 1024 * 1024) s.shm_size = hc.ShmSize;
  if (hc.Memory) s.mem_limit = hc.Memory;
  if (hc.NanoCpus) s.cpus = hc.NanoCpus / 1e9;
  if (hc.PidMode === 'host') s.pid = 'host';
  if (hc.IpcMode === 'host') s.ipc = 'host';
  if (cfg.Tty) s.tty = true;
  if (cfg.OpenStdin) s.stdin_open = true;
  if (hc.LogConfig && hc.LogConfig.Type && (hc.LogConfig.Type !== 'json-file' || nonEmpty(hc.LogConfig.Config))) {
    s.logging = { driver: hc.LogConfig.Type, ...(nonEmpty(hc.LogConfig.Config) ? { options: hc.LogConfig.Config } : {}) };
  }

  if (cfg.Healthcheck && !same(cfg.Healthcheck, ic.Healthcheck)) {
    const h = cfg.Healthcheck;
    if (h.Test && h.Test[0] === 'NONE') s.healthcheck = { disable: true };
    else if (h.Test && h.Test.length) {
      s.healthcheck = { test: h.Test.map(esc) };
      for (const [from, to] of [['Interval', 'interval'], ['Timeout', 'timeout'], ['StartPeriod', 'start_period']]) if (h[from]) s.healthcheck[to] = duration(h[from]);
      if (h.Retries) s.healthcheck.retries = h.Retries;
    }
  }

  const imageLabels = ic.Labels || {};
  const keep = {};
  for (const [k, v] of Object.entries(labels)) {
    if (k.startsWith('com.docker.compose.') || imageLabels[k] === v) continue;
    keep[k] = esc(v);
  }
  if (nonEmpty(keep)) s.labels = keep;

  const deps = {};
  for (const part of String(labels[L.dependsOn] || '').split(',')) {
    const [dep, condition] = part.split(':');
    if (dep && dep !== svcName && groups.has(dep)) deps[dep] = condition || 'service_started';
  }
  if (nonEmpty(deps)) {
    s.depends_on = Object.values(deps).every((c) => c === 'service_started') ? Object.keys(deps) : Object.fromEntries(Object.entries(deps).map(([d, condition]) => [d, { condition }]));
  }
  return s;
}

/**
 * @param {string} project compose project name
 * @param {object[]} containers `GET /containers/{id}/json` results of the project
 * @param {Record<string, object>} images `GET /images/{id}/json` results keyed by image ID
 */
export function composeFromInspect(project, containers, images = {}) {
  const warnings = [];
  const groups = new Map();
  for (const c of containers) {
    const labels = (c.Config && c.Config.Labels) || {};
    if (composeProjectOf(labels) !== project || isOneOff(labels)) continue;
    const svc = labels[L.service] || String(c.Name || c.Id).replace(/^\//, '');
    if (!groups.has(svc)) groups.set(svc, []);
    groups.get(svc).push(c);
  }
  if (!groups.size) throw new Error(`No containers found for compose project "${project}".`);
  const services = {};
  const topNets = {};
  const topVols = {};
  for (const [svc, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => Number((a.Config.Labels || {})[L.number] || 0) - Number((b.Config.Labels || {})[L.number] || 0));
    services[svc] = serviceDef(project, svc, list, containers, images, groups, topNets, topVols, warnings);
  }
  const doc = { services };
  if (nonEmpty(topNets)) doc.networks = topNets;
  if (nonEmpty(topVols)) doc.volumes = topVols;
  const header = [
    `# Rebuilt by DockElement from the running containers of compose project "${project}".`,
    '# Paths, environment values and networks are the ones the containers use today.',
    '# Redeploying recreates the containers from this file; volumes and bind-mounted data are kept.',
    '',
  ].join('\n');
  return { compose: header + YAML.stringify(doc, { lineWidth: 0 }), services: Object.keys(services), warnings };
}
