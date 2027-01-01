import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { HostClient, HostNotification } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { childEnv, colorName, createBlenderTools, createGuide, freeName, inspectGlb, lineDecoder, lookMatches, newestVersions, renderProgress, resolveDestination } from '../../src/main/tools/blender'

const dir = mkdtempSync(join(tmpdir(), 'nexora-blender-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const glb = (json: object): Buffer => {
  const text = Buffer.from(JSON.stringify(json))
  const head = Buffer.alloc(20)
  head.write('glTF', 0, 'ascii')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(20 + text.length, 8)
  head.writeUInt32LE(text.length, 12)
  head.write('JSON', 16, 'ascii')
  return Buffer.concat([head, text])
}

describe('what Blender reports is compared with what was asked', () => {
  const seen = (color: string, kind = 'wood', roughness = 0.5) => [{ name: 'Top', type: 'MESH', location: [0, 0, 0], materials: [{ name: 'm', kind, color, roughness }] }]
  it('accepts rounding, refuses another colour, material or an empty answer', () => {
    expect(lookMatches({ color: '#3b2314', material: 'wood' }, seen('#3c2313'))).toBe(true)
    expect(lookMatches({ color: '#3b2314' }, seen('#3b2320'))).toBe(false)
    expect(lookMatches({ material: 'metal' }, seen('#3b2314'))).toBe(false)
    expect(lookMatches({ roughness: 0.1 }, seen('#3b2314'))).toBe(false)
    expect(lookMatches({}, [])).toBe(false)
    expect(lookMatches({}, [...seen('#000000'), { name: 'Leg', type: 'MESH', location: [0, 0, 0] }])).toBe(false)
  })
  it('names colours in everyday Arabic', () => {
    expect(colorName('#3b2314')).toBe('بني غامق')
    expect(colorName('#0f0f10')).toBe('أسود')
    expect(colorName('#1d4ed8')).toBe('أزرق')
    expect(colorName('#c1121f')).toBe('أحمر')
  })
  it('reads the exported file itself', () => {
    expect(inspectGlb(glb({ meshes: [{}, {}], images: [{}] }))).toEqual({ meshes: 2, images: 1 })
    expect(inspectGlb(glb({ meshes: [{}] }).subarray(0, -1))).toBeNull()
    expect(inspectGlb(Buffer.from('not a model at all, really'))).toBeNull()
  })
})

describe('paths', () => {
  const none = () => false
  it('understands spoken folders, follows OneDrive, and adds the extension', () => {
    expect(resolveDestination('desktop/chair', '.glb', 'D:\\Out', 'C:\\Users\\u', none)).toBe('C:\\Users\\u\\Desktop\\chair.glb')
    expect(resolveDestination('Desktop\\a.GLB', '.glb', 'D:\\Out', 'C:\\Users\\u', () => true)).toBe('C:\\Users\\u\\OneDrive\\Desktop\\a.GLB')
    expect(resolveDestination('documents/chair', '.glb', 'D:\\Out', 'C:\\Users\\u', none, { documents: 'C:\\Users\\u\\OneDrive\\المستندات' })).toBe('C:\\Users\\u\\OneDrive\\المستندات\\chair.glb')
    expect(resolveDestination('كرسي', '.blend', 'D:\\Out', 'C:\\Users\\u', none)).toBe('D:\\Out\\كرسي.blend')
    expect(resolveDestination('"E:/x/y.blend"', '.blend', 'D:\\Out')).toBe('E:\\x\\y.blend')
  })
  it('automatic names never replace a file', () => {
    const taken = new Set(['D:\\Out\\table_2026-01-02_03-04.glb', 'D:\\Out\\table_2026-01-02_03-04_2.glb'])
    expect(freeName('D:\\Out', 'table', '.glb', new Date(2026, 0, 2, 3, 4), (p) => taken.has(String(p)))).toBe('D:\\Out\\table_2026-01-02_03-04_3.glb')
  })
  it('prefers the newest version', () => {
    expect(newestVersions(['Blender 4.5', 'Blender 5.10', 'Blender 5.3', 'readme'])).toEqual(['Blender 5.10', 'Blender 5.3', 'Blender 4.5'])
  })
})

describe('the mouse follows the work', () => {
  function guided(answer: () => Promise<unknown> = async () => ({ ok: true })) {
    const calls: unknown[] = []
    const shown: unknown[] = []
    let tell: (n: HostNotification) => void = () => {}
    const host = { connected: true, call: (method: string, args: unknown) => { calls.push([method, args]); return answer() }, onNotification: (fn: typeof tell) => { tell = fn; return () => {} } } as unknown as HostClient
    const bus = createBus()
    bus.on('pointer', (p) => shown.push(p))
    return { guide: createGuide(host, bus), calls, shown, tell: (n: HostNotification) => tell(n) }
  }
  const ctx = (signal = new AbortController().signal) => ({ epoch: 3, signal })
  const settled = () => new Promise((r) => setTimeout(r, 5))
  it('goes to each place, and only to the newest one when the work is faster', async () => {
    const { guide, calls, shown } = guided()
    for (const x of [10.4, 20, 30]) guide.point({ x, y: 5 }, ctx())
    await settled()
    expect(calls).toEqual([['input.move', { epoch: 3, x: 10, y: 5 }], ['input.move', { epoch: 3, x: 30, y: 5 }]])
    expect(shown).toHaveLength(2)
  })
  it('leaves the mouse to the user', async () => {
    const busy = guided()
    busy.tell({ method: 'event.userInput', params: { kind: 'mouse' } })
    busy.guide.point({ x: 1, y: 1 }, ctx())
    expect(busy.calls).toHaveLength(0)
    const taken = guided(() => Promise.reject(new Error('the user moved the mouse')))
    taken.guide.point({ x: 1, y: 1 }, ctx())
    await settled()
    taken.guide.point({ x: 2, y: 2 }, ctx())
    expect(taken.calls).toHaveLength(1)
  })
  it('a stopped step does not move it', () => {
    const { guide, calls } = guided()
    guide.point({ x: 1, y: 1 }, ctx(AbortSignal.abort()))
    expect(calls).toHaveLength(0)
  })
})

describe('bridge protocol', () => {
  it('reads messages cut anywhere, also inside an Arabic letter', () => {
    const lines: string[] = []
    const feed = lineDecoder((l) => lines.push(l))
    for (const byte of Buffer.from('{"a":"طاولة"}\n\n{"b":1}\n{"c"')) feed(Buffer.from([byte]))
    expect(lines).toEqual(['{"a":"طاولة"}', '{"b":1}'])
  })
  it('refuses an endless line', () => {
    const feed = lineDecoder(() => {}, 100)
    expect(() => { for (let i = 0; i < 20; i++) feed(Buffer.alloc(10, 65)) }).toThrow()
  })
  it('reads render progress', () => {
    expect(renderProgress('Fra:1 | Sample 32/128')).toBe(25)
    expect(renderProgress('Saved: x.png')).toBeNull()
  })
  it('keeps cloud credentials away from Blender', () => {
    expect(childEnv({ X: '1' }, { PATH: 'p', OPENAI_API_KEY: 'a', GITHUB_TOKEN: 'b', DB_PASSWORD: 'c' })).toEqual({ PATH: 'p', X: '1' })
  })
})

describe('risk', () => {
  const blender = createBlenderTools({ bus: createBus(), bridgePath: join(dir, 'missing', 'nexora_bridge.py'), blenderPath: process.execPath, outputDir: dir })
  const tool = (name: string) => blender.tools.find((t) => t.name === name)!
  const context = (signal: AbortSignal, epoch = 1) => ({ taskId: 't', stepId: 's', epoch, signal, log: () => {} })
  it('replacing an existing file needs approval, a new one does not', () => {
    writeFileSync(join(dir, 'mine.blend'), 'x')
    expect(tool('blender.save').assess!({ path: join(dir, 'mine.blend') })).toMatchObject({ risk: 'sensitive' })
    expect(tool('blender.save').assess!({ path: join(dir, 'new.blend') })).toBeNull()
    expect(tool('blender.export').assess!({ format: 'glb', path: join(dir, 'new.glb') })).toBeNull()
  })
  it('running code is always sensitive', () => expect(tool('blender.python')).toMatchObject({ risk: 'sensitive', category: 'run_code' }))
  it('a cancelled or outdated step never starts Blender', async () => {
    const stop = new AbortController()
    stop.abort()
    expect((await tool('blender.create_table').run({}, context(stop.signal))).ok).toBe(false)
    blender.cancelBelow(5)
    expect((await tool('blender.create_table').run({}, context(new AbortController().signal, 4))).ok).toBe(false)
    expect(blender.status()).toMatchObject({ connected: false })
    await blender.dispose()
  })
})
