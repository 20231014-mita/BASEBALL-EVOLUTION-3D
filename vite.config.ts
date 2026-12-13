import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { execSync } from 'node:child_process';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

function buildId(): string {
  const sha = process.env.GITHUB_SHA || (() => { try { return execSync('git rev-parse HEAD').toString().trim(); } catch { return 'local'; } })();
  return sha.slice(0, 7);
}

/** Emits sw.js with a precache list of every built file so the game works fully offline after the first visit. */
function serviceWorker(): Plugin {
  return {
    name: 'be3d-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = new Set<string>(['./', './index.html']);
      for (const f of Object.keys(bundle)) if (!f.endsWith('.map')) files.add('./' + f);
      const walk = (dir: string) => {
        for (const n of readdirSync(dir)) {
          const p = join(dir, n);
          if (statSync(p).isDirectory()) walk(p);
          else files.add('./' + relative('public', p).split('\\').join('/'));
        }
      };
      walk('public');
      const version = `${pkg.version}-${Date.now().toString(36)}`;
      const src = readFileSync('src/sw-template.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('__PREFIX__', process.env.VITE_CHANNEL === 'dev' ? 'be3d-dev-' : 'be3d-')
        .replace('__SUBAPPS__', JSON.stringify(process.env.VITE_CHANNEL === 'dev' ? [] : ['./dev/']))
        .replace('__FILES__', JSON.stringify([...files].sort(), null, 0));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorker()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_BUILD__: JSON.stringify(`${buildId()} ${new Date().toISOString().slice(0, 10)}`) },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/react')) return 'react';
          return undefined;
        },
      },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
} as any);
