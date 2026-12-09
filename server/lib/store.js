import fs from 'node:fs';
import path from 'node:path';

const EMPTY = () => ({
  schema: 1,
  users: [],
  sessions: {},
  licenses: [],
  githubAccounts: [],
  cloudflareAccounts: [],
  stacks: [],
  environments: [],
  settings: {},
  audit: [],
});

/**
 * Tiny JSON document store. Everything lives in memory and is flushed to disk
 * atomically (write temp + rename) shortly after each mutation.
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.timer = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let data = EMPTY();
    if (fs.existsSync(file)) {
      try {
        data = { ...EMPTY(), ...JSON.parse(fs.readFileSync(file, 'utf8')) };
      } catch (err) {
        const backup = `${file}.corrupt-${Date.now()}`;
        fs.copyFileSync(file, backup);
        console.error(`[store] could not parse ${file}; backup saved to ${backup}`, err.message);
      }
    }
    this.data = data;
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 25);
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  audit(actor, action, detail = '') {
    this.data.audit.unshift({ at: new Date().toISOString(), actor: actor || 'system', action, detail: String(detail).slice(0, 300) });
    if (this.data.audit.length > 500) this.data.audit.length = 500;
    this.save();
  }
}
