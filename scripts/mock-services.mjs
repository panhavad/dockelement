#!/usr/bin/env node
// Starts the mock Docker Engines (local + edge host), GitHub and Cloudflare APIs on fixed local ports.
import { createMockDocker, createMockGithub, createMockCloudflare, listen } from '../server/mock/services.js';

export const MOCK_PORTS = { docker: 23750, github: 23751, cloudflare: 23752, edgeDocker: 23753 };

export async function startMocks(ports = MOCK_PORTS) {
  const d = createMockDocker();
  const e = createMockDocker({ seed: 'edge', name: 'edge-host-1' });
  const g = createMockGithub();
  const c = createMockCloudflare();
  await listen(d.server, ports.docker);
  await listen(e.server, ports.edgeDocker);
  await listen(g.server, ports.github);
  await listen(c.server, ports.cloudflare);
  return { docker: d, edgeDocker: e, github: g, cloudflare: c, close: () => [d, e, g, c].forEach((m) => m.server.close()) };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  await startMocks();
  console.log(`[mock] docker :${MOCK_PORTS.docker}  edge docker :${MOCK_PORTS.edgeDocker}  github :${MOCK_PORTS.github}  cloudflare :${MOCK_PORTS.cloudflare}`);
}
