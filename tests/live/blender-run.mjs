// Bundles a TypeScript live check (it imports app code with path aliases) and runs it with plain Node.
//   node tests/live/blender-run.mjs tests/live/blender-live.ts [args…]
import { spawn } from 'node:child_process'
import { basename, resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../..')
const [entry, ...args] = process.argv.slice(2)
const outDir = resolve(root, 'test-results/live-bundles')
const name = basename(entry, '.ts')
await build({
  root,
  configFile: false,
  logLevel: 'warn',
  resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
  ssr: { external: true },
  build: { ssr: resolve(root, entry), outDir, emptyOutDir: false, target: 'node24', minify: false, rollupOptions: { output: { entryFileNames: `${name}.mjs` } } }
})
spawn(process.execPath, [resolve(outDir, `${name}.mjs`), ...args], { stdio: 'inherit', cwd: root }).on('exit', (code) => process.exit(code ?? 1))
