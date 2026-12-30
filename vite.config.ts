import { execFileSync } from 'node:child_process';
import { relative } from 'node:path';
import { defineConfig, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function buildSolver() {
  execFileSync(
    'cargo',
    [
      'rustc',
      '--manifest-path',
      'thermal/Cargo.toml',
      '--locked',
      '--offline',
      '--lib',
      '--crate-type',
      'cdylib',
      '--target',
      'wasm32-unknown-unknown',
      '--target-dir',
      'thermal/target',
      '--release',
    ],
    { stdio: 'inherit' },
  );
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'dayhouse-thermal',
      buildStart: buildSolver,
      hotUpdate({ file }) {
        if (this.environment.name !== 'client') return;
        const path = normalizePath(relative('thermal', file));
        if (!path.startsWith('src/') && path !== 'Cargo.toml' && path !== 'Cargo.lock') return;
        // A running instance owns the entire thermal history. Reload only after a successful build.
        buildSolver();
        this.environment.hot.send({ type: 'full-reload' });
        return [];
      },
    },
  ],
  server: { watch: { ignored: ['**/thermal/target/**'] } },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules\/three\// }],
        },
      },
    },
  },
});
