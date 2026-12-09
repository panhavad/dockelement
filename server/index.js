import { createApp } from './app.js';

const app = createApp();
const addr = await app.listen();
console.log(`[dockelement] v${app.cfg.build.version || app.cfg.version} listening on http://${addr.address}:${addr.port}`);
console.log(`[dockelement] docker host: ${app.cfg.dockerHost}${app.cfg.mockMode ? ' (mock mode)' : ''}`);

const docker = await app.svc.docker.ping();
if (!docker) console.warn('[dockelement] warning: Docker engine is not reachable yet.');

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    console.log(`[dockelement] ${sig} received, shutting down`);
    const t = setTimeout(() => process.exit(0), 5000);
    t.unref();
    await app.close().catch(() => {});
    process.exit(0);
  });
}
