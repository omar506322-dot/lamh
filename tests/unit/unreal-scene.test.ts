import { describe, expect, it, vi } from 'vitest'
import type { ToolContext, ToolResult } from '../../src/shared/contracts'
import { drawWish, wishFrom } from '../../src/main/minecraft/builder'
import { DESIGNS } from '../../src/main/minecraft/designs'
import { createUnrealSceneTools, objectsFrom, standing } from '../../src/main/tools/unreal-scene'
import { partsOf } from '../../src/main/unreal/blocks'
import { extentOf, linear, painted, scriptFor } from '../../src/main/unreal/scene'

const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 3, signal: new AbortController().signal, log: () => {} }

/** An editor that remembers what it was asked and answers like the batch does. */
function editor(answer: (data: any) => object | string) {
  const asked: any[] = []
  const call = vi.fn(async (_id: string, _tool: string, args: any) => {
    const script: string = args.arguments.script
    if (!script) return { text: '{"returnValue":true}', failed: false }
    const data = JSON.parse(JSON.parse(/\nDATA = json\.loads\((".*")\)\n$/s.exec(script)![1]!))
    asked.push(data)
    const a = answer(data)
    return typeof a === 'string' ? { text: `ValueError: ${a}\nTraceback`, failed: true } : { text: JSON.stringify({ returnValue: JSON.stringify(a) }), failed: false }
  })
  const keys = vi.fn(async (m: string) => (m === 'windows.list' ? { windows: [{ windowId: 'w', processName: 'UnrealEditor', title: 'x', active: true }] } : {}))
  const fromBlender = vi.fn(async (): Promise<ToolResult> => ({ ok: true, verified: true, summary: '', data: { path: 'C:\\out\\كرسي LAMH 1.fbx' } }))
  const tools = createUnrealSceneTools({ call: call as never, host: { call: keys as never }, fromBlender })
  return { asked, keys, call, fromBlender, run: (name: string, args: object = {}) => { const t = tools.find((x) => x.name === name)!; return t.run(t.input.parse(args) as never, ctx) } }
}
const told = (name: string) => ({ name, at: [0, 0, 0], size: [1, 1, 1] })
const obeys = (d: any): object => d.op === 'make' ? { made: d.objects.map((o: any) => told(o.name)), refs: d.objects.map((o: any) => ({ refPath: o.name })) }
  : d.op === 'look' ? { level: '/L', count: 0, objects: [] } : d.op === 'change' ? { changed: d.names.map(told), before: [{ actor: 1 }] } : d.op === 'remove' ? { removed: d.names }
    : d.op === 'bring' ? { made: [told(d.name)], refs: [{ refPath: 'c' }], asset: '/Game/x', slots: [], assets: 1, triangles: 3 } : d.op === 'light' ? { pitch: d.pitch, before: [{}], refs: [] } : {}

describe('what stands in an Unreal level', () => {
  it('four cubes with two metres between two neighbours', () => {
    expect(objectsFrom({ objects: [{ shape: 'cube', count: 4, gap: 2 }] }).map((o) => o.at[0])).toEqual([-4.5, -1.5, 1.5, 4.5])
  })
  it('things without a place stand next to each other', () => {
    const [a, b] = objectsFrom({ objects: [{ shape: 'cube', size: [2, 2, 2] }, { shape: 'sphere' }] })
    expect(b!.at[0] - 0.5).toBeGreaterThanOrEqual(a!.at[0] + 1)
  })
  it('a table is one object; its four legs reach the floor', () => {
    const [table, ...more] = objectsFrom({ group: 'طاولة', objects: [{ shape: 'cube', size: [1.6, 0.9, 0.06], at: [0, 0, 0.72] }, { shape: 'cube', size: [0.08, 0.08, 0.72], at: [0, 0, 0], count: 2, gap: 1.3, rows: 2, rowGap: 0.6 }] })
    expect(more).toEqual([])
    expect(table!.parts).toHaveLength(5)
    expect(table!.parts.slice(1).every((p) => p.at[2] - p.size[2] / 2 === 0)).toBe(true)
    expect(extentOf([table!]).size.map((v) => Math.round(v * 100) / 100)).toEqual([1.6, 0.9, 0.78])
  })
  it('every ready building becomes a few hundred shapes, none below the ground and no colour unknown', () => {
    for (const design of DESIGNS) {
      const parts = partsOf(standing(drawWish(wishFrom({ design })).cells))
      expect(parts.length, design).toBeGreaterThan(5)
      expect(parts.length, design).toBeLessThan(2500)
      expect(Math.min(...parts.map((p) => p.at[2] - p.size[2] / 2)), design).toBeGreaterThanOrEqual(-0.001)
      expect(parts.filter((p) => p.color === '#ff00ff').map((p) => p.name), design).toEqual([])
      expect(parts.every((p) => p.size.every((v) => v > 0)), design).toBe(true)
    }
  })
  it('one material per colour and finish', () => {
    const { materials, objects } = painted([{ name: 'a', at: [0, 0, 0], parts: [{ shape: 'cube', at: [0, 0, 0], size: [1, 1, 1], color: '#FF0000', finish: 'matte' }, { shape: 'cube', at: [0, 0, 1], size: [1, 1, 1], color: '#ff0000', finish: 'matte' }] }])
    expect(materials).toEqual([{ name: 'ff0000_matte', color: [1, 0, 0], finish: 'matte' }])
    expect((objects[0] as any).parts.map((p: any) => p.material)).toEqual([0, 0])
    expect(linear('#808080')[0]).toBeCloseTo(0.2159, 3)
  })
  it('a name can never become code', () => {
    const name = '"""\n import os #\\" \u2028'
    const line = scriptFor({ name }).split('\n').filter((l) => l.startsWith('DATA = '))
    expect(line).toHaveLength(1)
    expect(JSON.parse(JSON.parse(/\((".*")\)$/s.exec(line[0]!)![1]!))).toEqual({ name })
  })
})

describe('Unreal tools', () => {
  it('says what to do when no project is connected', async () => {
    const tools = createUnrealSceneTools({ call: async () => null, host: { call: (async () => ({ windows: [] })) as never } })
    const r = await tools.find((t) => t.name === 'unreal.build')!.run({ design: 'castle' } as never, ctx)
    expect(r).toMatchObject({ ok: false })
    expect(r.summary).toContain('افتح مشروع')
  })
  it('changes the last thing when no name is given, and takes it back', async () => {
    const e = editor(obeys)
    await e.run('unreal.add', { objects: [{ shape: 'cube', name: 'مكعب', color: '#c1121f' }] })
    await e.run('unreal.change', { scale: 2 })
    expect(e.asked.at(-1)).toMatchObject({ op: 'change', names: ['مكعب'], scale: 2 })
    await e.run('unreal.undo')
    expect(e.asked.at(-1)).toMatchObject({ op: 'restore', before: [{ actor: 1 }] })
    await e.run('unreal.undo')
    expect(e.asked.at(-1)).toMatchObject({ op: 'sweep', refs: [{ refPath: 'مكعب' }] })
    expect((await e.run('unreal.undo')).ok).toBe(false)
  })
  it('a changed building stands where the old one stood', async () => {
    const e = editor(obeys)
    await e.run('unreal.build', { design: 'castle' })
    await e.run('unreal.rebuild', { roof: 'red' })
    expect(e.asked.at(-1)).toMatchObject({ op: 'make', replace: 'قلعة' })
  })
  it('asks which one when several fit', async () => {
    const r = await editor(() => 'SEVERAL a|b').run('unreal.remove', { names: ['x'] })
    expect(r.summary).toContain('أيها تقصد')
  })
  it('brings the Blender model with its own folder name in plain letters', async () => {
    const e = editor(obeys)
    expect(await e.run('unreal.import', { name: 'كرسي' })).toMatchObject({ ok: true, verified: true })
    expect(e.asked.at(-1)).toMatchObject({ op: 'bring', name: 'كرسي', asset: 'LAMH_1', file: 'C:/out/كرسي LAMH 1.fbx' })
  })
  it('exports nothing when no level is open', async () => {
    const e = editor(() => 'x')
    await e.run('unreal.import')
    expect(e.fromBlender).not.toHaveBeenCalled()
    expect((await editor(obeys).run('unreal.import', { file: 'C:\\x\\run.exe' })).ok).toBe(false)
  })
})
