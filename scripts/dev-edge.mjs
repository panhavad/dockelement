#!/usr/bin/env node
// Local dev: runs an edge agent against the second mock Docker engine started by `npm run dev:mock`.
//   node scripts/dev-edge.mjs <EDGE_KEY> [port]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEdgeAgent } from '../server/edge-app.js';
import { MOCK_PORTS } from './mock-services.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const key = process.argv[2] || process.env.EDGE_KEY;
const port = Number(process.argv[3] || 4280);
if (!key) {
  console.error('usage: node scripts/dev-edge.mjs <EDGE_KEY> [port]');
  process.exit(1);
}
const agent = createEdgeAgent({
  edgeKey: key,
  dataDir: path.join(root, 'data-edge'),
  dockerHost: `tcp://127.0.0.1:${MOCK_PORTS.edgeDocker}`,
  dockerCli: path.join(root, 'scripts', 'mock-docker-cli.mjs'),
  gitBin: path.join(root, 'scripts', 'mock-git.mjs'),
  githubWeb: `http://127.0.0.1:${MOCK_PORTS.github}`,
});
const addr = await agent.listen(port, '127.0.0.1');
console.log(`[dev-edge] edge agent on http://127.0.0.1:${addr.port} -> mock docker :${MOCK_PORTS.edgeDocker}`);
