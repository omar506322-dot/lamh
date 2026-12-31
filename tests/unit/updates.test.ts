import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BusEvents } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createUpdater, EVERY, FIRST_CHECK, LATER, type Engine } from '../../src/main/updates'

function setup(options: { packaged?: boolean; broken?: boolean } = {}) {
  const engine = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(() => Promise.resolve()), downloadUpdate: vi.fn(() => Promise.resolve()), install: vi.fn(() => true)
  })
  const bus = createBus()
  const seen: BusEvents['update'][] = []
  bus.on('update', (u) => seen.push(u))
  const world = { auto: true, busy: false }
  const quit = vi.fn()
  const log = vi.fn()
  const updater = createUpdater({ load: options.packaged === false ? null : () => options.broken ? Promise.reject(new Error('missing')) : Promise.resolve(engine as unknown as Engine), bus, current: '0.1.0', auto: () => world.auto, busy: () => world.busy, quit, log })
  return { engine, updater, seen, world, quit, log }
}

const settled = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)

describe('updates', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('looks by itself, fetches the new version and says when it is ready', async () => {
    const { engine, updater, seen } = setup()
    updater.start()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK)
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
    engine.emit('update-available', { version: '0.2.0' })
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
    engine.emit('download-progress', { percent: 40.2 })
    engine.emit('download-progress', { percent: 40.7 })
    engine.emit('update-downloaded', { version: '0.2.0' })
    expect(seen.map((u) => [u.phase, u.percent])).toEqual([['checking', undefined], ['downloading', 0], ['downloading', 40], ['ready', undefined]])
    expect(updater.status).toEqual({ phase: 'ready', version: '0.2.0', current: '0.1.0' })
  })

  it('looks again every few hours, but not once a version is waiting', async () => {
    const { engine, updater } = setup()
    updater.start()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK)
    engine.emit('update-not-available', { version: '0.1.0' })
    await vi.advanceTimersByTimeAsync(EVERY)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
    engine.emit('update-available', { version: '0.2.0' })
    engine.emit('update-downloaded', { version: '0.2.0' })
    await vi.advanceTimersByTimeAsync(EVERY * 3)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('leaves a game alone and looks when it is over', async () => {
    const { engine, updater, world } = setup()
    world.busy = true
    updater.start()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK + LATER * 3)
    expect(engine.checkForUpdates).not.toHaveBeenCalled()
    world.busy = false
    await vi.advanceTimersByTimeAsync(LATER)
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
  })

  it('does not look by itself when the user turned that off, and does when asked', async () => {
    const { engine, updater, world } = setup()
    world.auto = false
    updater.start()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK + EVERY)
    expect(engine.checkForUpdates).not.toHaveBeenCalled()
    updater.check()
    await settled()
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
  })

  it('tells about a failure only when the user asked, and can try again', async () => {
    const { engine, updater, log } = setup()
    updater.start()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK)
    engine.emit('error', new Error('ENOTFOUND'))
    expect(updater.status.phase).toBe('idle')
    updater.check()
    await settled()
    engine.emit('error', new Error('ENOTFOUND'))
    expect(updater.status).toMatchObject({ phase: 'failed', error: expect.stringContaining('الإنترنت') })
    expect(log).toHaveBeenCalledTimes(2)
    updater.check()
    await settled()
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(3)
  })

  it('installs only after everything is closed, and opens the app again', async () => {
    const { engine, updater, quit } = setup()
    updater.check()
    await settled()
    updater.install()
    expect(quit).not.toHaveBeenCalled()
    engine.emit('update-available', { version: '0.2.0' })
    engine.emit('update-downloaded', { version: '0.2.0' })
    updater.install()
    expect(quit).toHaveBeenCalledOnce()
    expect(engine.install).not.toHaveBeenCalled()
    expect(updater.finish(false)).toBe(true)
    expect(engine.install).toHaveBeenCalledWith(true, true)
  })

  it('leaves a plain close to the library, which installs without opening the app', async () => {
    const { engine, updater } = setup()
    updater.check()
    await settled()
    engine.emit('update-available', { version: '0.2.0' })
    engine.emit('update-downloaded', { version: '0.2.0' })
    expect(engine.autoInstallOnAppQuit).toBe(true)
    expect(updater.finish(false)).toBe(false)
    expect(updater.finish(true)).toBe(true)
  })

  it('survives a library that cannot be loaded', async () => {
    const { updater } = setup({ broken: true })
    updater.check()
    await settled()
    expect(updater.status.phase).toBe('failed')
  })

  it('does nothing when run from the source folder', async () => {
    const { updater, seen } = setup({ packaged: false })
    updater.start(); updater.check(); updater.install()
    await vi.advanceTimersByTimeAsync(EVERY)
    expect(updater.status.phase).toBe('off')
    expect(seen).toEqual([])
    expect(updater.finish(true)).toBe(false)
  })
})
