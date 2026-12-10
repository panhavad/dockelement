#!/usr/bin/env node
// Pre-deployment security check: dependency audit, static source scan, deployment config checks
// and the security-focused test suites. Writes reports/SECURITY-REPORT.md.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const add = (area, check, ok, detail = '') => results.push({ area, check, ok, detail });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// 1. Dependency audit
for (const [label, args] of [['production dependencies', ['audit', '--omit=dev', '--json']], ['all dependencies (incl. build tools)', ['audit', '--json']]]) {
  const r = spawnSync(npm, args, { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  try {
    const j = JSON.parse(r.stdout);
    const v = (j.metadata && j.metadata.vulnerabilities) || {};
    const high = (v.high || 0) + (v.critical || 0);
    add('Dependencies', `npm audit - ${label}`, high === 0, `critical ${v.critical || 0}, high ${v.high || 0}, moderate ${v.moderate || 0}, low ${v.low || 0}`);
  } catch {
    add('Dependencies', `npm audit - ${label}`, false, 'audit could not run (offline?)');
  }
}

// 2. Static scan
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', 'dist', 'mock'].includes(e.name)) walk(p, out);
    } else if (/\.(m?js|jsx)$/.test(e.name)) out.push(p);
  }
  return out;
}
const sources = [...walk(path.join(root, 'server')), ...walk(path.join(root, 'web', 'src'))];
const rules = [
  ['No eval / new Function', /\beval\s*\(|new Function\s*\(/],
  ['No shell execution (exec/execSync/shell:true)', /import\s*\{[^}]*\b(exec|execSync)\b[^}]*\}\s*from\s*['"](node:)?child_process['"]|shell:\s*true/],
  ['No raw HTML injection in the UI', /dangerouslySetInnerHTML|\.innerHTML\s*=/],
  ['No hard-coded credentials', /(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC )?PRIVATE KEY-----|GOCSPX-[A-Za-z0-9_-]{20,})/],
  ['No disabled TLS verification', /rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/],
];
for (const [name, re] of rules) {
  const hits = sources.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f));
  add('Static analysis', name, hits.length === 0, hits.length ? hits.join(', ') : `${sources.length} files scanned`);
}
const spawnUses = sources.filter((f) => /\bspawn\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f));
add('Static analysis', 'Child processes use argument arrays (spawn) only', spawnUses.every((f) => f.includes('proc.js')), spawnUses.join(', '));

// 3. Deployment configuration
const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
const edgeCompose = fs.readFileSync(path.join(root, 'docker-compose.edge.yml'), 'utf8');
const nasCompose = fs.readFileSync(path.join(root, 'docker-compose.nas.yml'), 'utf8');
const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
for (const [label, text] of [['docker-compose.yml', compose], ['docker-compose.edge.yml', edgeCompose]]) {
  add('Deployment', `${label} exposes no host ports`, !/^\s*ports\s*:/m.test(text));
  add('Deployment', `${label}: tunnel_net is an external network`, /tunnel_net:\s*\n\s*external:\s*true/.test(text));
  add('Deployment', `${label}: DockElement image is built locally (pull_policy: build)`, /pull_policy:\s*build/.test(text) && /build:/.test(text));
}
add('Deployment', 'No auto-updater services or scripts', !/watchtower|ouroboros|auto-?update/i.test(`${compose}\n${edgeCompose}\n${nasCompose}\n${dockerfile}`.replace(/--no-autoupdate/g, '')));
add('Deployment', 'Edge agent requires EDGE_KEY', /EDGE_KEY=\$\{EDGE_KEY:\?/.test(edgeCompose));
add('Deployment', 'docker-compose.nas.yml uses the published GHCR image', /image:\s*ghcr\.io\/panhavad\/dockelement:latest/.test(nasCompose) && !/build:/.test(nasCompose));
{
  const dataDir = (nasCompose.match(/^\s*- DATA_DIR=(\/\S+)\s*$/m) || [])[1];
  const escaped = dataDir && dataDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  add('Deployment', 'docker-compose.nas.yml: data path identical on host and in container', !!dataDir && new RegExp(`^\\s*- ${escaped}:${escaped}\\s*$`, 'm').test(nasCompose));
}
add('Deployment', 'docker-compose.nas.yml: client IP headers not trusted by default (port open on LAN)', /^\s*- TRUST_PROXY=0\s*$/m.test(nasCompose));
add('Deployment', 'docker-compose.nas.yml: no ${VAR} substitution (UGOS project editor compatible)', !/\$\{/.test(nasCompose.replace(/^\s*#.*$/gm, '')));
add('Deployment', 'Healthchecks follow the configured PORT', (dockerfile.match(/HEALTHCHECK[^\n]*\$\{PORT:-80\}/g) || []).length === 2);
add('Deployment', 'App listens on port 80 inside the container', /PORT=80/.test(dockerfile));
add('Deployment', 'Production image installs runtime dependencies only', /npm ci --omit=dev/.test(dockerfile));

// 4. Security test suites
const t = spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'test/auth.test.js', 'test/http.test.js', 'test/admin.test.js', 'test/unit.test.js', 'test/docker.test.js', 'test/edge.test.js'], { cwd: root, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' } });
const out = `${t.stdout}${t.stderr}`;
const pass = Number((/ℹ pass (\d+)/.exec(out) || [])[1] || 0);
const fail = Number((/ℹ fail (\d+)/.exec(out) || [])[1] || 0);
add('Security tests', 'Authentication, authorization, CSRF, rate limiting, 2FA, session, headers, cache, traversal, Docker allow-list, edge request signing', t.status === 0, `${pass} passed, ${fail} failed`);

const failed = results.filter((r) => !r.ok);
const md = [
  '# DockElement security report',
  '',
  `- Date: ${new Date().toISOString()}`,
  `- Result: **${failed.length ? 'ATTENTION REQUIRED' : 'PASS'}** (${results.length - failed.length}/${results.length} checks passed)`,
  '',
  '| Area | Check | Result | Detail |',
  '| --- | --- | --- | --- |',
  ...results.map((r) => `| ${r.area} | ${r.check} | ${r.ok ? 'PASS' : 'FAIL'} | ${String(r.detail).replace(/\|/g, '/')} |`),
  '',
  '## Built-in protections verified by the tests',
  '',
  '- Passwords hashed with scrypt (random salt); constant-time comparison; generic login errors.',
  '- Login, registration and license redemption are rate limited per client address.',
  '- Sessions: random 256-bit tokens stored as SHA-256 hashes, `HttpOnly` + `SameSite=Lax` cookies, `Secure` behind HTTPS proxies, revoked on password change/reset.',
  '- CSRF: every state-changing API call requires the `X-Requested-With: DockElement` header and a JSON body.',
  '- TOTP 2FA (RFC 6238) with replay protection and single-use recovery codes; optional enforcement for all users.',
  '- GitHub/Cloudflare tokens, the Google client secret, stack environment variables and license keys are encrypted with AES-256-GCM at rest.',
  '- Docker Engine access goes through an allow-list proxy (no exec, no raw container create, no swarm, no image create outside the pull job).',
  '- Git URLs, branches, repository names, compose paths and hostnames are validated to stop command, argument and path injection.',
  '- Strict Content-Security-Policy, X-Frame-Options DENY, nosniff, Referrer-Policy and Permissions-Policy headers.',
  '- Pending, expired and 2FA-required accounts can sign in but every feature endpoint returns 403.',
  '- Edge agents only accept requests signed with HMAC-SHA256 over timestamp, method, path and body hash using a per-environment key (5 minute window); invalid signatures are rate limited. Git tokens and stack variables inside edge jobs are additionally AES-GCM encrypted. Agents enforce their own Docker allow-list.',
  '',
  '## Operational notes',
  '',
  '- Any approved user can deploy arbitrary compose files, which is equivalent to root on the Docker host (same model as Portainer). Approve users carefully.',
  '- Set `APP_SECRET` to keep encrypted data portable; otherwise a random key is stored in the data directory (`secret.key`). Back it up together with `db.json`.',
].join('\n');
fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
fs.writeFileSync(path.join(root, 'reports', 'SECURITY-REPORT.md'), md);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  [${r.area}] ${r.check}${r.detail ? ` - ${r.detail}` : ''}`);
console.log('\nReport: reports/SECURITY-REPORT.md');
process.exit(failed.length ? 1 : 0);
