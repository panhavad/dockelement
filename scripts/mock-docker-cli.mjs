#!/usr/bin/env node
// Emulates the subset of `docker compose` used by DockElement against the mock Docker engine.
import fs from 'node:fs';
import YAML from 'yaml';

const args = process.argv.slice(2);
const host = (process.env.DOCKER_HOST || '').replace(/^tcp:\/\//, 'http://');

if (args[0] === 'version' || args[0] === '--version') {
  console.log('Docker version 27.3.1-mock');
  process.exit(0);
}
if (args[0] !== 'compose') {
  console.error(`mock docker: unsupported command ${args.join(' ')}`);
  process.exit(1);
}

let project = '';
let projectDir = '';
const files = [];
const rest = [];
for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if (a === '-p') project = args[++i];
  else if (a === '-f') files.push(args[++i]);
  else if (a === '--project-directory') projectDir = args[++i];
  else rest.push(a);
}
const action = rest[0];

const normNets = (n) => (Array.isArray(n) ? Object.fromEntries(n.map((k) => [k, {}])) : n || undefined);
const services = {};
const externalNetworks = {};
const volumes = {};
try {
  for (const f of files) {
    const doc = YAML.parse(fs.readFileSync(f, 'utf8')) || {};
    for (const [name, def] of Object.entries(doc.services || {})) {
      const prev = services[name] || {};
      const merged = { ...prev, ...def };
      if (prev.networks || def.networks) merged.networks = { ...normNets(prev.networks), ...normNets(def.networks) };
      services[name] = merged;
    }
    for (const [key, def] of Object.entries(doc.networks || {})) if (def && def.external) externalNetworks[key] = def.name || key;
    Object.assign(volumes, Object.fromEntries(Object.entries(doc.volumes || {}).map(([k, v]) => [k, v || {}])));
  }
  // Interpolate ${VAR} from the environment like compose does.
  const interpolate = (v) => (typeof v === 'string' ? v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(:?-([^}]*))?\}/g, (_, k, __, def) => process.env[k] ?? def ?? '') : v);
  for (const s of Object.values(services)) {
    if (s.image) s.image = interpolate(s.image);
    if (Array.isArray(s.environment)) s.environment = s.environment.map(interpolate);
    else if (s.environment) for (const k of Object.keys(s.environment)) s.environment[k] = interpolate(String(s.environment[k]));
  }
} catch (err) {
  console.error(`mock compose: ${err.message}`);
  process.exit(1);
}

if (action === 'up') console.log(` Network ${project}_default  Created`);
const res = await fetch(`${host}/_mock/compose`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ project, action, services, externalNetworks, volumes, projectDir, noStart: rest.includes('--no-start'), removeVolumes: rest.includes('-v'), configFiles: files.join(',') }),
}).catch((err) => ({ ok: false, json: async () => ({ message: err.message }) }));
const data = await res.json();
if (!res.ok) {
  console.error(`Error response from daemon: ${data.message}`);
  process.exit(1);
}
for (const line of data.output || []) console.log(line);
process.exit(0);
