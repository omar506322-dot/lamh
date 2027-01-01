// Bundles a live voice script with Vite (it imports app code with aliases) and runs it under plain Node.
// Usage: node tests/live/voice-run.mjs <script name without voice-> [args]
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../..')
const [name = 'local', ...args] = process.argv.slice(2)
const outDir = join(root, 'test-results/voice/build', name)
// electron-vite turns "?modulePath" into a separate chunk; here the engine is a second entry instead.
const modulePath = {
  name: 'module-path',
  enforce: 'pre',
  resolveId: (id) => (id.endsWith('?modulePath') ? '\0engine-path' : null),
  load: (id) => (id === '\0engine-path' ? "import { fileURLToPath } from 'node:url'\nexport default fileURLToPath(new URL('./engine.mjs', import.meta.url))" : null)
}
await build({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [modulePath],
  resolve: { alias: { '@shared': join(root, 'src/shared') } },
  ssr: { external: ['sherpa-onnx-node', 'electron', 'transcribe-cpp'] },
  build: {
    ssr: true,
    outDir,
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: { main: join(root, `tests/live/voice-${name}.ts`), engine: join(root, 'src/main/voice/engine.ts') },
      output: { format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' }
    }
  }
})
process.exit(spawnSync(process.execPath, [join(outDir, 'main.mjs'), ...args], { cwd: root, stdio: 'inherit' }).status ?? 1)
