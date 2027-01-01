import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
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

// Only the checked field ships, never the offline solver or a recorded day.
function buildAirflow() {
  const field = execFileSync(
    'cargo',
    [
      'run',
      '--manifest-path',
      'thermal/Cargo.toml',
      '--target-dir',
      'thermal/target',
      '--locked',
      '--offline',
      '--release',
      '--bin',
      'airflow',
    ],
    { maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const data = gzipSync(field);
  const digest = createHash('sha256').update(data).digest('base64');
  writeFileSync('thermal/target/courtyard.flow', data);
  writeFileSync('thermal/target/courtyard.integrity', 'sha256-' + digest);
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'dayhouse-thermal',
      buildStart() {
        buildSolver();
        buildAirflow();
      },
      hotUpdate({ file }) {
        if (this.environment.name !== 'client') return;
        const path = normalizePath(relative('thermal', file));
        const cargo = path === 'Cargo.toml' || path === 'Cargo.lock';
        const rust = path === 'build.rs' || (path.startsWith('src/') && path.endsWith('.rs'));
        if (!rust && !cargo) return;
        // A running instance owns the entire thermal history. Reload only after a successful build.
        if (
          cargo ||
          path === 'src/bin/airflow.rs' ||
          path.startsWith('src/bin/airflow/') ||
          path === 'src/courtyard/geometry.rs'
        ) {
          buildAirflow();
          // Raw imports are cached and target/ is outside the watch set.
          this.environment.moduleGraph.invalidateAll();
        }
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
