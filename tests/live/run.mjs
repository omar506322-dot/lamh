// Bundles a live check (it imports app code with path aliases) and runs it with plain Node, or with Electron's own Node;
// --app starts Electron itself, for checks that need its windows.
//   node tests/live/run.mjs [--electron | --app] <name without .ts> [args…]
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../..')
const given = process.argv.slice(2)
const asApp = given[0] === '--app'
const inElectron = asApp || given[0] === '--electron'
const [name, ...args] = given.slice(inElectron ? 1 : 0)
if (!name) throw new Error('usage: node tests/live/run.mjs [--electron] <name without .ts> [args…]')
const outDir = resolve(root, 'test-results/live-bundles', name)
// electron-vite turns "?modulePath" into a separate chunk; here the voice engine is a second entry instead.
const modulePath = {
  name: 'module-path',
  enforce: 'pre',
  resolveId: (id) => (id.endsWith('?modulePath') ? '\0engine-path' : null),
  load: (id) => (id === '\0engine-path' ? "import { fileURLToPath } from 'node:url'\nexport default fileURLToPath(new URL('./engine.mjs', import.meta.url))" : null)
}
await build({
  root, configFile: false, logLevel: 'warn', plugins: [modulePath],
  resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
  ssr: { external: ['sherpa-onnx-node', 'electron', 'transcribe-cpp', 'playwright-core'] },
  build: {
    ssr: true, outDir, emptyOutDir: true, minify: false, target: 'node24',
    rollupOptions: {
      input: { run: resolve(root, `tests/live/${name}.ts`), ...(name.startsWith('voice-') && { engine: resolve(root, 'src/main/voice/engine.ts') }) },
      output: { format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' }
    }
  }
})
const program = inElectron ? resolve(root, 'node_modules/electron/dist/electron.exe') : process.execPath
process.exit(spawnSync(program, [resolve(outDir, 'run.mjs'), ...args], { stdio: 'inherit', cwd: root, env: { ...process.env, ...(inElectron && !asApp && { ELECTRON_RUN_AS_NODE: '1' }) } }).status ?? 1)
