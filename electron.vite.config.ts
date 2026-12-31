import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const alias = { '@shared': resolve(import.meta.dirname, 'src/shared') }
export default defineConfig({
  // Bundled, not read file by file from node_modules at every start; playwright-core and sherpa load when first used.
  main: { resolve: { alias }, build: { externalizeDeps: { exclude: ['@modelcontextprotocol/sdk', 'zod', 'electron-updater'] } } },
  preload: { resolve: { alias }, build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    resolve: { alias },
    plugins: [react()],
    build: {
      minify: true,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'src/renderer/index.html'), overlay: resolve(import.meta.dirname, 'src/renderer/overlay.html'), notch: resolve(import.meta.dirname, 'src/renderer/notch.html') }
      }
    }
  }
})
