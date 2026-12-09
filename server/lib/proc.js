import { spawn } from 'node:child_process';
import path from 'node:path';

const MAX_OUTPUT = 200_000;

/**
 * Runs a command and captures its output. `.js`/`.mjs` commands are executed
 * with the current Node binary (used for the mock Docker CLI in dev/tests).
 */
export function runCommand(cmd, args, { cwd, env, timeout = 10 * 60 * 1000, onLine } = {}) {
  let file = cmd;
  let finalArgs = args;
  if (/\.(m?js)$/.test(cmd)) {
    file = process.execPath;
    finalArgs = [cmd, ...args];
  }
  return new Promise((resolve) => {
    let output = '';
    const append = (chunk) => {
      const text = chunk.toString('utf8');
      if (output.length < MAX_OUTPUT) output += text;
      if (onLine) text.split(/\r?\n/).filter(Boolean).forEach(onLine);
    };
    let child;
    try {
      child = spawn(file, finalArgs, { cwd, env, windowsHide: true });
    } catch (err) {
      resolve({ code: -1, output: `Failed to start ${cmd}: ${err.message}` });
      return;
    }
    const timer = setTimeout(() => {
      append(Buffer.from(`\n[timeout after ${Math.round(timeout / 1000)}s]\n`));
      child.kill('SIGKILL');
    }, timeout);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${output}\nFailed to run ${path.basename(cmd)}: ${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, output });
    });
  });
}

/** Environment passed to docker/git child processes - never leaks server secrets. */
export function childEnv(cfg, extra = {}) {
  const keep = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY', 'LANG'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  env.DOCKER_HOST = cfg.dockerHost;
  env.GIT_TERMINAL_PROMPT = '0';
  return { ...env, ...extra };
}
