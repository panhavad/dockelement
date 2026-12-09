#!/usr/bin/env node
// Emulates the subset of `git` used by DockElement against the mock GitHub server.
import fs from 'node:fs';
import path from 'node:path';

const raw = process.argv.slice(2);
const args = [];
for (let i = 0; i < raw.length; i++) {
  if (raw[i] === '-c') i++;
  else args.push(raw[i]);
}
const cmd = args[0];

async function fetchRepo(url, branch) {
  const u = new URL(url);
  const res = await fetch(`${u.origin}/_mock/git${u.pathname}?branch=${encodeURIComponent(branch)}`);
  const data = await res.json();
  if (!res.ok) {
    console.error(`fatal: ${data.message}`);
    process.exit(128);
  }
  return data;
}

function writeTree(dir, data, meta) {
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  for (const [p, content] of Object.entries(data.files)) {
    const target = path.join(dir, p);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  fs.writeFileSync(path.join(dir, '.git', 'HEAD_SHA'), data.sha);
  fs.writeFileSync(path.join(dir, '.git', 'mock.json'), JSON.stringify(meta));
}

const positional = (list) => list.filter((a) => !a.startsWith('-'));

if (cmd === 'ls-remote') {
  const [url, ref] = positional(args.slice(1));
  const branch = ref.replace('refs/heads/', '');
  const data = await fetchRepo(url, branch);
  console.log(`${data.sha}\trefs/heads/${branch}`);
} else if (cmd === 'clone') {
  const bi = args.indexOf('--branch');
  const branch = args[bi + 1];
  const after = args.slice(args.indexOf('--') + 1);
  const [url, dir] = after;
  console.log(`Cloning into '${path.basename(dir)}'...`);
  writeTree(dir, await fetchRepo(url, branch), { url, branch });
} else if (cmd === 'fetch') {
  const meta = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.git', 'mock.json'), 'utf8'));
  const branch = args[args.length - 1].replace('refs/heads/', '');
  const data = await fetchRepo(meta.url, branch);
  fs.writeFileSync(path.join(process.cwd(), '.git', 'FETCH.json'), JSON.stringify({ ...data, branch }));
  console.log(`From ${meta.url}\n * branch            ${branch}     -> FETCH_HEAD`);
} else if (cmd === 'reset') {
  const meta = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.git', 'mock.json'), 'utf8'));
  const data = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.git', 'FETCH.json'), 'utf8'));
  writeTree(process.cwd(), data, meta);
  console.log(`HEAD is now at ${data.sha.slice(0, 7)} mock commit`);
} else if (cmd === 'rev-parse') {
  process.stdout.write(fs.readFileSync(path.join(process.cwd(), '.git', 'HEAD_SHA'), 'utf8'));
} else {
  console.error(`mock git: unsupported command ${cmd}`);
  process.exit(1);
}
