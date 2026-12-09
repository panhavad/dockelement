import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const buildTime = new Date().toISOString();

export default defineConfig(({ command }) => {
  const buildId = command === 'build' ? `${pkg.version}-${crypto.randomBytes(5).toString('hex')}` : 'dev';
  return {
    root: 'web',
    publicDir: 'public',
    plugins: [
      preact(),
      {
        name: 'dockelement-build-info',
        apply: 'build',
        writeBundle(opts) {
          fs.writeFileSync(path.join(opts.dir, 'build-info.json'), JSON.stringify({ version: pkg.version, buildId, buildTime }, null, 2));
        },
      },
    ],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_ID__: JSON.stringify(buildId),
      __BUILD_TIME__: JSON.stringify(buildTime),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      assetsDir: 'assets',
      chunkSizeWarningLimit: 900,
    },
    server: {
      proxy: {
        '/api': { target: `http://127.0.0.1:${process.env.API_PORT || 4180}`, changeOrigin: false, xfwd: true },
      },
    },
  };
});
