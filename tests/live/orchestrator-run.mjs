// Bundles tests/live/orchestrator-live.ts and runs it inside Electron's own Node: node tests/live/orchestrator-run.mjs
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../..')
const outDir = resolve(root, 'test-results/live-bundles/orchestrator-live')
await build({
  root, configFile: false, logLevel: 'warn',
  resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
  build: { ssr: resolve(root, 'tests/live/orchestrator-live.ts'), outDir, emptyOutDir: true, target: 'node24', rollupOptions: { output: { entryFileNames: 'run.mjs' } } }
})
const electron = resolve(root, 'node_modules/electron/dist/electron.exe')
process.exit(spawnSync(electron, [resolve(outDir, 'run.mjs')], { stdio: 'inherit', cwd: root, timeout: 55_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).status ?? 1)
