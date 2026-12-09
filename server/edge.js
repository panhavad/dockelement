import { createEdgeAgent } from './edge-app.js';

let agent;
try {
  agent = createEdgeAgent();
} catch (err) {
  console.error(`[dockelement-edge] ${err.message}`);
  process.exit(1);
}
const addr = await agent.listen();
console.log(`[dockelement-edge] v${agent.cfg.version} listening on http://${addr.address}:${addr.port}`);
console.log(`[dockelement-edge] docker host: ${agent.cfg.dockerHost}`);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    const t = setTimeout(() => process.exit(0), 3000);
    t.unref();
    await agent.close().catch(() => {});
    process.exit(0);
  });
}
