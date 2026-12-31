// Bundles a live check (which imports app code through aliases) and runs it: node tests/live/host-run.mjs host-control
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../..')
const name = process.argv[2]
if (!name) throw new Error('usage: node tests/live/host-run.mjs <script name without .ts>')
const outDir = resolve(root, 'test-results/live-bundles', name)
await build({
  root,
  configFile: false,
  logLevel: 'warn',
  resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
  ssr: { external: ['playwright-core'] },
  build: { ssr: resolve(root, 'tests/live', `${name}.ts`), outDir, emptyOutDir: true, target: 'node24', rollupOptions: { output: { entryFileNames: 'run.mjs' } } }
})
process.exit(spawnSync(process.execPath, [resolve(outDir, 'run.mjs'), ...process.argv.slice(3)], { stdio: 'inherit', cwd: root }).status ?? 1)
