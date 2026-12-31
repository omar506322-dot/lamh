import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { safeStorage } from 'electron'
import type { BrainProviderId } from '@shared/contracts'

type Stored = Partial<Record<BrainProviderId, string>>
const PROVIDERS: BrainProviderId[] = ['openai', 'gemini', 'anthropic', 'openrouter']

/** API keys, encrypted with DPAPI (the user's Windows account). They are read only inside the main process. */
export function createKeyVault(file: string) {
  const load = (): Stored => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Stored) : {})
  const save = (s: Stored) => {
    writeFileSync(file + '.tmp', JSON.stringify(s))
    renameSync(file + '.tmp', file)
  }
  const check = (p: BrainProviderId) => {
    if (!PROVIDERS.includes(p)) throw new Error('مزوّد غير معروف')
  }
  return {
    get(p: BrainProviderId): string | null {
      const v = load()[p]
      if (!v) return null
      try {
        return safeStorage.decryptString(Buffer.from(v, 'base64'))
      } catch {
        // Encrypted by another Windows account or a restored backup: unusable, so treat it as missing.
        return null
      }
    },
    set(p: BrainProviderId, key: string) {
      check(p)
      if (!/^[\x21-\x7e]{16,400}$/.test(key)) throw new Error('شكل المفتاح غير صحيح')
      if (!safeStorage.isEncryptionAvailable()) throw new Error('تشفير Windows غير متاح، فلن أحفظ المفتاح')
      save({ ...load(), [p]: safeStorage.encryptString(key).toString('base64') })
    },
    remove(p: BrainProviderId) {
      check(p)
      const s = load()
      delete s[p]
      save(s)
    },
    status(): Record<BrainProviderId, boolean> {
      const s = load()
      return { openai: !!s.openai, gemini: !!s.gemini, anthropic: !!s.anthropic, openrouter: !!s.openrouter, local: true }
    }
  }
}
export type KeyVault = ReturnType<typeof createKeyVault>
