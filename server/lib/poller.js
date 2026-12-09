/**
 * Polling mode: periodically compares the remote branch head of every Git
 * stack that has polling enabled and redeploys when a new commit appears.
 */
export class Poller {
  constructor(svc) {
    this.svc = svc;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(() => {}), this.svc.cfg.pollTickMs);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  due(stack, now) {
    const p = stack.polling;
    if (stack.source !== 'git' || !p || !p.enabled) return false;
    const interval = Math.max(30, Number(p.intervalSec) || 300) * 1000;
    return !p.lastCheckAt || now - Date.parse(p.lastCheckAt) >= interval;
  }

  async tick(now = Date.now()) {
    if (this.running) return;
    this.running = true;
    try {
      for (const stack of [...this.svc.stacks.stacks]) {
        if (!this.due(stack, now) || this.svc.stacks.busy.has(stack.id)) continue;
        await this.check(stack);
      }
    } finally {
      this.running = false;
    }
  }

  async check(stack) {
    const p = stack.polling;
    p.lastCheckAt = new Date().toISOString();
    try {
      const sha = await this.svc.stacks.remoteCommit(stack);
      p.lastError = '';
      p.lastSeenCommit = sha;
      if (sha !== stack.git.commit) {
        await this.svc.stacks.deploy(stack, { reason: `new commit ${sha.slice(0, 7)}`, actor: 'poller' });
        return true;
      }
    } catch (err) {
      p.lastError = err.message;
    } finally {
      this.svc.store.save();
    }
    return false;
  }
}
