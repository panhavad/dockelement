#!/usr/bin/env node
// Runs every test file, writes reports/TEST-REPORT.md (+ a timestamped copy) and refreshes the README summary.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const files = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.js')).sort();
const reportsDir = path.join(root, 'reports');
fs.mkdirSync(reportsDir, { recursive: true });

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const suites = [];
let raw = '';
const started = Date.now();
for (const file of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', `test/${file}`], { cwd: root, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' } });
  const out = strip(`${r.stdout}\n${r.stderr}`);
  raw += `\n===== ${file} =====\n${out}`;
  const tests = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(✔|✖)\s+(.+?)\s+\((\d+(?:\.\d+)?)ms\)\s*$/.exec(line);
    if (m && !/^failing tests/.test(m[2])) tests.push({ ok: m[1] === '✔', name: m[2], ms: Number(m[3]) });
  }
  const uniq = [];
  const seen = new Set();
  for (const t of tests) {
    const key = `${t.ok}|${t.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(t);
  }
  suites.push({ file, tests: uniq, code: r.status, ms: Date.now() - t0 });
  console.log(`${r.status === 0 ? 'PASS' : 'FAIL'} ${file} (${uniq.filter((t) => t.ok).length}/${uniq.length})`);
}

const total = suites.reduce((a, s) => a + s.tests.length, 0);
const passed = suites.reduce((a, s) => a + s.tests.filter((t) => t.ok).length, 0);
const failed = total - passed;
const now = new Date();
const stamp = now.toISOString().replace(/[:T]/g, '-').slice(0, 19);
const lines = [
  `# DockElement test report`,
  '',
  `- Version: **v${pkg.version}**`,
  `- Date: ${now.toISOString()}`,
  `- Node.js: ${process.version} on ${process.platform}`,
  `- Result: **${failed === 0 ? 'PASS' : 'FAIL'}** - ${passed}/${total} tests passed in ${(Date.now() - started) / 1000}s`,
  `- Environment: mock Docker Engine, mock GitHub, mock Cloudflare and mock Google OAuth (no real Docker daemon required)`,
  '',
  '| Suite | Tests | Passed | Failed | Duration |',
  '| --- | ---: | ---: | ---: | ---: |',
  ...suites.map((s) => `| ${s.file} | ${s.tests.length} | ${s.tests.filter((t) => t.ok).length} | ${s.tests.filter((t) => !t.ok).length} | ${(s.ms / 1000).toFixed(1)}s |`),
  '',
  ...suites.flatMap((s) => [`## ${s.file}`, '', ...s.tests.map((t) => `- ${t.ok ? '[PASS]' : '[FAIL]'} ${t.name} (${Math.round(t.ms)} ms)`), '']),
];
const md = lines.join('\n');
fs.writeFileSync(path.join(reportsDir, 'TEST-REPORT.md'), md);
fs.writeFileSync(path.join(reportsDir, `test-report-${stamp}.md`), md);
fs.writeFileSync(path.join(reportsDir, 'test-output.log'), raw);

const readme = path.join(root, 'README.md');
if (fs.existsSync(readme)) {
  const summary = [
    '<!-- TEST-SUMMARY:START -->',
    `Last run: ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC - **${passed}/${total} passed** (${failed} failed) on Node.js ${process.version}. Full report: [reports/TEST-REPORT.md](reports/TEST-REPORT.md).`,
    '',
    '| Suite | Tests | Passed | Failed |',
    '| --- | ---: | ---: | ---: |',
    ...suites.map((s) => `| ${s.file} | ${s.tests.length} | ${s.tests.filter((t) => t.ok).length} | ${s.tests.filter((t) => !t.ok).length} |`),
    '<!-- TEST-SUMMARY:END -->',
  ].join('\n');
  const text = fs.readFileSync(readme, 'utf8');
  if (text.includes('<!-- TEST-SUMMARY:START -->')) fs.writeFileSync(readme, text.replace(/<!-- TEST-SUMMARY:START -->[\s\S]*<!-- TEST-SUMMARY:END -->/, summary));
}

console.log(`\n${passed}/${total} passed. Report: reports/TEST-REPORT.md`);
process.exit(failed === 0 && suites.every((s) => s.code === 0) ? 0 : 1);
