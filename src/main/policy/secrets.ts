import { normalize } from '../nlu/normalize'

export type SecretKind = 'password' | 'card' | 'key' | 'otp' | 'iban'

const KEY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, /\bAIza[0-9A-Za-z_-]{30,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_[A-Za-z0-9_]{20,}/g, /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/g, /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|(?:\s+[A-Za-z0-9+/=]{12,})*)/g
]
const SECRET_FIELD = /pass(word|wd|phrase)?$|secret|token|api[_-]?key|authorization|^otp$|^cvv$|^cvc$|^pin$|credential/i
const PASSWORD_WORD = /(كلمه (ال)?(سر|مرور)|كلمات (ال)?(سر|مرور)|باسوورد|باسورد|بسورد|الرقم السري|رقم سري|رمز الدخول|\bpass ?word\b|\bpass ?code\b|\bpin\b|\bcvv\b)/
const OTP_WORD = /(رمز|كود|otp|code|تحقق|verification)/

const luhn = (digits: string): boolean => {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return sum % 10 === 0
}
const CARD = /\d(?:[ -]?\d){12,18}/g
const isCard = (s: string): boolean => { const d = s.replace(/\D/g, ''); return !/^(\d)\1+$/.test(d) && luhn(d) }

/** Finds text that must never be kept in memory. Errs on the side of refusing. */
export function detectSecret(text: string): SecretKind | null {
  if (KEY_PATTERNS.some((p) => { p.lastIndex = 0; return p.test(text) })) return 'key'
  const n = normalize(text)
  if ([...n.matchAll(CARD)].some((m) => isCard(m[0]))) return 'card'
  if (/\b[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){3,7}(?: ?[a-z0-9]{1,3})?\b/.test(n)) return 'iban'
  // "كلمة السر ..." with anything after or before it is treated as the secret itself.
  if (PASSWORD_WORD.test(n) && n.replace(PASSWORD_WORD, '').trim().length > 0) return 'password'
  if (OTP_WORD.test(n) && /\b\d{4,8}\b/.test(n)) return 'otp'
  // A long random-looking token.
  if (/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{28,}\b/.test(text)) return 'key'
  return null
}

const MASK = '•••'
export function redactText(text: string): string {
  let out = text
  for (const p of KEY_PATTERNS) out = out.replace(p, MASK)
  out = out.replace(CARD, (m) => (isCard(m) ? MASK : m))
  return out.replace(/((?:كلمة (?:ال)?(?:سر|مرور)|باسوورد|باسورد|الرقم السري|password|passcode|pin|cvv)\s*(?:هي|هو|is|[:=])?\s*)(\S+)/gi, `$1${MASK}`)
}

/** Deep copy with secret-looking fields and values masked. */
export function redact(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_FIELD.test(k) && v !== undefined && v !== null ? MASK : redact(v)]))
  }
  return value
}
