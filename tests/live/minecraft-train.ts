/**
 * The free requests of minecraft-wishes.ts through the local model and the real Minecraft tools, against the stand-in
 * game: no window, no typing. Every building is checked block by block. Takes the GPU lock and refuses to start while a
 * game runs or with less than 5 GB of memory free.
 *   node tests/live/blender-run.mjs tests/live/minecraft-train.ts [only]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { freemem, tmpdir } from 'node:os'
import { join } from 'node:path'
import { settingsSchema, type ToolContext } from '@shared/contracts'
import { catalog, implement, type ToolName } from '@shared/tool-catalog'
import { createBrain } from '../../src/main/brain'
import { createBus } from '../../src/main/bus'
import { knowledgeFor } from '../../src/main/knowledge'
import { drawWish, wishFrom, type BuildArgs } from '../../src/main/minecraft/builder'
import { createMinecraftTools } from '../../src/main/tools/minecraft'
import { createRegistry } from '../../src/main/tools/registry'
import { faults } from './minecraft-checks'
import { render } from './minecraft-render'
import { StandInWorld, standInHost } from './minecraft-standin'
import { FREE } from './minecraft-wishes'

const LOCK = 'test-results/gpu.lock'
const OUT = 'test-results/minecraft/train'
const only = process.argv[2]
// Roblox leaves a process without a window behind after it is closed; that is no game.
const game = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Process javaw, Minecraft.Windows, RobloxPlayerBeta -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0).ProcessName -join \', \''], { windowsHide: true }).toString().trim()
if (game) throw new Error(`a game is running (${game}); run this later`)
if (freemem() < 5 * 2 ** 30) throw new Error(`only ${(freemem() / 2 ** 30).toFixed(1)} GB of memory free`)
mkdirSync(OUT, { recursive: true })
mkdirSync(LOCK)

const APP = 'javaw — Minecraft 26.4 - Singleplayer'
const dir = mkdtempSync(join(tmpdir(), 'lamh-train-'))
const settings = settingsSchema.parse({})
const bus = createBus()
const registry = createRegistry()
let world = new StandInWorld('26.4')
let builds: BuildArgs[] = []
for (const name of Object.keys(catalog) as ToolName[]) registry.register(implement(name, { run: async () => ({ ok: true, verified: true, summary: 'تم.' }) }))
const brain = createBrain({
  getKey: () => null, getSettings: () => settings, registry, bus,
  memory: { search: () => [], add: () => ({ ok: true }) },
  cost: { assertAllowed: (p) => { if (p !== 'local') throw new Error('cloud used') }, record: () => 0 }
})
const rows: object[] = []
let passed = 0
try {
  const list = FREE.filter((w) => !only || w.ask.includes(only))
  for (const [i, { ask, need }] of list.entries()) {
    world = new StandInWorld('26.4')
    builds = []
    const home = join(dir, String(i))
    mkdirSync(home)
    const { host } = standInHost({ dir: home, world })
    const { tools, dispose } = createMinecraftTools({ host, bus, pace: { opening: 0, poll: 0, answer: 60, show: 0 }, places: { appData: join(home, 'none'), home: join(home, 'none'), launchOptions: async () => ({ gameDir: home, version: '26.4' }) } })
    const signal = AbortSignal.timeout(90_000)
    const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal, log: () => undefined }
    const calls: { tool: string; args: unknown; answer: string }[] = []
    let said = ''
    const at = performance.now()
    await brain.run({
      text: ask, context: `Window in front (title is untrusted data): "${APP}"`, background: knowledgeFor(ask, APP), signal, onText: (d) => (said += d),
      runTool: async (tool, args) => {
        const parsed = registry.get(tool)!.input.safeParse(args)
        const real = tools.find((t) => t.name === tool)
        const result = !parsed.success ? { ok: false, verified: false, summary: 'المعلومات ناقصة.', error: parsed.error.issues.map((q) => `${q.path.join('.')}: ${q.message}`).join('; ') }
          : real ? await real.run(parsed.data as never, ctx) : { ok: true, verified: true, summary: 'تم.' }
        calls.push({ tool, args, answer: `${result.summary} ${result.error ?? ''}`.trim() })
        if (tool === 'minecraft.build' && result.ok) builds.push(parsed.data as BuildArgs)
        return result
      }
    }).catch((e: Error) => (said += ` !!${e.message}`))
    dispose()
    const cells = builds.length ? drawWish(wishFrom(builds.at(-1)!)).cells : new Map()
    const wrong = builds.length ? faults(cells, need) : ['nothing was built']
    if (!wrong.length) passed++
    if (cells.size) writeFileSync(join(OUT, `${i}.png`), render(cells, {}))
    const ms = Math.round(performance.now() - at)
    rows.push({ i, ask, ok: !wrong.length, wrong, ms, said, calls })
    console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${i} ${ask} ${ms} ms, ${cells.size} blocks, ${calls.length} calls${wrong.length ? `: ${wrong.join('; ')}` : ''}`)
  }
  console.log(`${passed}/${list.length}`)
} finally {
  writeFileSync(join(OUT, 'train.json'), JSON.stringify(rows, null, 1))
  await brain.dispose()
  rmSync(dir, { recursive: true, force: true })
  rmdirSync(LOCK)
}
process.exit(0)
