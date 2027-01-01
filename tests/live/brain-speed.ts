/**
 * How fast the local model is on this PC: loading, first token cold and warm, tokens a second, prompt cache, memory taken.
 *   node tests/live/blender-run.mjs tests/live/brain-speed.ts
 * Takes about a minute. Refuses to start while a game runs or memory is short.
 */
import { execFileSync } from 'node:child_process'
import { settingsSchema } from '@shared/contracts'
import { catalog, implement, type ToolName } from '@shared/tool-catalog'
import { createBrain } from '../../src/main/brain'
import { freeRamMb, freeVramMb } from '../../src/main/brain/capacity'
import { createBus } from '../../src/main/bus'
import { createRegistry } from '../../src/main/tools/registry'

// Roblox leaves a process without a window behind after it is closed; that is no game.
const game = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Process javaw, Minecraft.Windows, RobloxPlayerBeta -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0).ProcessName -join \', \''], { windowsHide: true }).toString().trim()
if (game || freeRamMb() < 5_000) {
  console.log(`NOT RUN: ${game ? `${game} is running` : `only ${freeRamMb()} MB of memory is free`}`)
  process.exit(0)
}
const memory = async (): Promise<string> => `RAM free ${freeRamMb()} MB, video memory free ${await freeVramMb()} MB`
const bus = createBus()
const registry = createRegistry()
for (const name of Object.keys(catalog) as ToolName[]) registry.register(implement(name, { run: async () => ({ ok: true, verified: true, summary: 'تم.' }) }))
let first = 0
bus.on('metric', (m) => { if (m.name === 'brain.first_token_ms') first = m.value })
bus.on('health', (h) => console.log(`  [${h.ok ? 'ok' : 'DOWN'}] ${h.message}`))
let used = { input: 0, cached: 0, output: 0 }
const settings = settingsSchema.parse({})
const brain = createBrain({
  getKey: () => null, getSettings: () => settings, registry, bus,
  memory: { search: () => [], add: () => ({ ok: true }) },
  cost: { assertAllowed: () => {}, record: (u) => { used = { input: u.inputTokens ?? 0, cached: u.cachedTokens ?? 0, output: u.outputTokens ?? 0 }; return 0 } }
})
try {
  console.log('before', await memory())
  const from = performance.now()
  await brain.warm()
  console.log(`load and first prompt ${Math.round(performance.now() - from)} ms`, brain.status(), await memory())
  for (const text of ['كيفك اليوم؟', 'شو عاصمة اليابان؟', 'اعملي طاولة خشب', 'اكتبلي فقرة من خمس جمل عن تاريخ القهوة العربية']) {
    const started = performance.now()
    await brain.run({ text, context: '', signal: AbortSignal.timeout(40_000), onText: () => {}, runTool: async () => ({ ok: true, verified: true, summary: 'تم.' }) })
    const ms = performance.now() - started
    console.log(`«${text}» first token ${Math.round(first)} ms, whole ${Math.round(ms)} ms, prompt ${used.input} (reused ${used.cached}), answer ${used.output}, ${(used.output / Math.max((ms - first) / 1000, 0.001)).toFixed(1)} tokens/s`)
  }
} finally {
  await brain.dispose()
  await new Promise((r) => setTimeout(r, 800))
  console.log('after', await memory())
}
