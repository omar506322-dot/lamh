import { describe, expect, it } from 'vitest'
import { KNOWN_APPS } from '../../src/main/host/apps'
import { bestName, soundsLike, soundsOf } from '../../src/main/nlu/sounds'

const bare = (name: string) => name.replace(/ [\d.]+a?$/, '')
/** What is on a workshop PC beside the known names: many programs that must not be opened by mistake. */
const MORE = ['TLauncher', 'Minecraft Launcher', 'PolyBoard 7.09a', 'OptiCut 6.05', 'Roblox Player', 'NVIDIA App', '7-Zip File Manager', 'Git Bash', 'Node.js', 'WinRAR', 'uTorrent', 'Microsoft Store', 'Xbox', 'Notepad++', 'Audacity', 'HandBrake', 'Bandicam', 'Battle.net', 'Brave', 'Opera GX', 'Python 3.13', 'Riot Client', 'Valorant', 'GeForce NOW']
const INSTALLED = [...KNOWN_APPS, ...MORE.filter((n) => !KNOWN_APPS.some((a) => a.name === n)).map((name) => ({ name }))]
const said = (heard: string) => { const m = bestName(heard, INSTALLED); return m ? `${m.sure ? '' : '?'}${bare(m.name)}` : null }

describe('names by sound', () => {
  it.each([
    ['Bully Board', 'PolyBoard'], ['بليبارد', 'PolyBoard'], ['بولي بورد', 'PolyBoard'], ['polly bored', 'PolyBoard'], ['بوليبورد', 'PolyBoard'], ['بلي بورد', 'PolyBoard'], ['Poly Bord', 'PolyBoard'], ['بولي بوت', 'PolyBoard'],
    ['باور بونت', 'PowerPoint'], ['بوربونت', 'PowerPoint'], ['تي لنشر', 'TLauncher'], ['Tea Launcher', 'TLauncher'], ['تي لانشر', 'TLauncher'], ['T launcher', 'TLauncher'],
    ['بلندار', 'Blender'], ['بلاندر', 'Blender'], ['Blinder', 'Blender'], ['ديسكورت', 'Discord'], ['فوتو شب', 'Photoshop'], ['تلي جرام', 'Telegram'], ['سبوتي فاي', 'Spotify'], ['ماينكرافت لانشر', 'Minecraft Launcher'],
    ['اوبتي كات', 'OptiCut'], ['Opti cat', 'OptiCut'], ['اليستريتر', 'Illustrator'], ['جوجل كروم', 'Google Chrome'], ['فالورانت', 'Valorant'], ['اوداسيتي', 'Audacity']
  ])('%s is %s', (heard, name) => {
    expect(said(heard)?.replace('?', '')).toBe(name)
  })
  it('is sure about the names from the real session', () => {
    for (const heard of ['Bully Board', 'بليبارد', 'بولي بورد', 'Polyboard', 'polly bored']) expect(said(heard), heard).toBe('PolyBoard')
  })
  it.each(['قائش', 'تاخت', 'كرباي', 'الملف', 'الباب', 'الشباك', 'بارد', 'القناة', 'الفيديو', 'الموضوع', 'الدولاب', 'كتاب', 'السيارة', 'مشروع', 'صفحة', 'door', 'the window', 'my homework'])('%s is no program', (heard) => {
    const m = bestName(heard, INSTALLED)
    expect(m?.sure ?? false, `${heard} → ${m?.name} ${m?.score}`).toBe(false)
  })
  it('never takes one known program for another', () => {
    for (const a of KNOWN_APPS) for (const alias of [a.name, ...a.aliases]) {
      const m = bestName(alias, INSTALLED)
      if (m?.sure) expect(bare(m.name), alias).toBe(a.name)
    }
  }, 20_000) // Every name against every program: 4 s alone, more beside other tests
  it('asks when two are equally near', () => {
    expect(bestName('بولي', ['Polly', 'Bully'])?.sure ?? false).toBe(false)
    expect(bestName('xyz', [])).toBeNull()
    expect(bestName('', INSTALLED)).toBeNull()
  })
  it('hears both scripts alike, and fast', () => {
    expect(soundsOf('PolyBoard').replace(/[a-z]/g, '')).toBe(soundsOf('بولي بورد').replace(/[a-z]/g, ''))
    expect(soundsLike('ساكل', 'سكر')).toBeGreaterThan(0.6)
    expect(soundsLike('PolyBoard', 'Blender')).toBeLessThan(0.6)
    const many = Array.from({ length: 400 }, (_, i) => `Program number ${i} ${'abcdefgh'[i % 8]}`)
    bestName('بليبارد', many)
    // The fastest run is the cost of the matcher; the others include whatever else the PC does.
    const runs = Array.from({ length: 20 }, () => {
      const t = performance.now()
      bestName('بليبارد', [...INSTALLED, ...many])
      return performance.now() - t
    })
    expect(Math.min(...runs)).toBeLessThan(25)
  })
})
