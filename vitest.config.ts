import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  // tests/live needs a real desktop, Blender or models and is run explicitly.
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node', testTimeout: 20_000 }
})
