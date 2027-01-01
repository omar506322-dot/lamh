import type { BrainLevel, BrainProviderId, Settings } from '@shared/contracts'
import { matchVerb, NEXT, QUESTION } from '../nlu/lexicon'
import { tokenize } from '../nlu/normalize'

export const LEVELS: readonly BrainLevel[] = ['fast', 'medium', 'strong', 'pro']
export type CloudProvider = Exclude<BrainProviderId, 'local'>

export const DEFAULT_MODELS: Record<CloudProvider, Record<BrainLevel, string>> = {
  openai: { fast: 'gpt-6-luna', medium: 'gpt-6.1-terra', strong: 'gpt-6.2-sol', pro: 'gpt-6.3-astra' },
  // gemini-4-carbon has no free tier.
  gemini: { fast: 'gemini-3.8-flash', medium: 'gemini-3.8-flash', strong: 'gemini-4-carbon', pro: 'gemini-4-carbon' },
  anthropic: { fast: 'claude-haiku-5-5', medium: 'claude-sonnet-5-6', strong: 'claude-opus-5-6', pro: 'claude-fable-5-2' },
  // Ids from https://openrouter.ai/api/v1/models on 2026-12-30.
  openrouter: { fast: 'openai/gpt-6-luna', medium: 'anthropic/claude-sonnet-5.6', strong: 'anthropic/claude-opus-5.6', pro: 'openai/gpt-6.3-astra' }
}
/** The strongest Gemini text model with a free tier; at the upper levels it thinks longer instead. */
const FREE_GEMINI = 'gemini-3.8-flash'

export interface Target { provider: BrainProviderId; model: string; effort: 'low' | 'medium' | 'high' }
const EFFORT: Record<BrainLevel, Target['effort']> = { fast: 'low', medium: 'medium', strong: 'high', pro: 'high' }

/** Every level falls back to the free model on this PC. */
export const localTarget = (level: BrainLevel): Target => ({ provider: 'local', model: 'local', effort: EFFORT[level] })

/** When this PC has no memory left for its own model, a free one elsewhere may think for it. */
export const freeCloud = (level: BrainLevel): Target => ({ provider: 'gemini', model: FREE_GEMINI, effort: EFFORT[level] })

/** Which model answers at this level. Whether it may be used is decided right before each request, not here. */
export function targetFor(level: BrainLevel, settings: Settings, hasKey: (p: BrainProviderId) => boolean): Target {
  const effort = EFFORT[level]
  const chosen = settings.brain.levels?.[level]
  if (chosen) {
    if (chosen.provider === 'local' || !hasKey(chosen.provider)) return localTarget(level)
    return { provider: chosen.provider, model: chosen.model || DEFAULT_MODELS[chosen.provider][level], effort }
  }
  if (settings.freeOnly) return hasKey('gemini') ? { provider: 'gemini', model: FREE_GEMINI, effort } : localTarget(level)
  const provider = (['openai', 'anthropic', 'gemini', 'openrouter'] as const).find(hasKey)
  return provider ? { provider, model: DEFAULT_MODELS[provider][level], effort } : localTarget(level)
}

export interface Demand {
  level: BrainLevel
  /** The user wants something done, so an answer without any tool call is suspicious. */
  action: boolean
  /** One single action: once it is verified, its own summary is the answer. */
  single: boolean
}

const HARD = /(خطه|خطط|حلل|تحليل|قارن|مقارنه|برمج|كود|سكربت|بايثون|صلح|اكتشف|ليش|فسر|بالتفصيل|لخص|راجع|رتب|نظم|غرفه|خطوه|analy|compare|debug|refactor|script|explain|step by step|\bplan\b)/

/** What was already started by the live intent engine is announced in front of the rest: "(بدأ تنفيذه: …) rest". */
export const withoutStarted = (text: string): string => text.replace(/^\(بدأ تنفيذه: [^)]*\)\s*/, '')

/** Cheap estimate from the wording. The user's level is the ceiling; a simple request goes to a faster one. */
export function measure(text: string, ceiling: BrainLevel): Demand {
  const tokens = tokenize(withoutStarted(text))
  let actions = 0
  let joins = 0
  for (let i = 0; i < tokens.length; i++) {
    if (matchVerb(tokens[i])) actions++
    if (NEXT.match(tokens, i)) joins++
  }
  const words = tokens.filter((t) => !t.punct).length
  const plain = tokens.map((t) => t.n).join(' ')
  const question = plain.includes('?') || QUESTION.match(tokens, 0) !== null
  let score = 0
  if (actions > 1 || joins > 0) score++
  if (actions > 2) score++
  if (words > 25) score++
  if (words > 60) score++
  if (HARD.test(plain)) score += 2
  return {
    level: LEVELS[Math.min(score, LEVELS.indexOf(ceiling))]!,
    action: actions > 0 && !question,
    // "وأرجلها سودا" adds a detail without a verb, so a joining word alone makes it more than one action.
    single: actions === 1 && score === 0 && !question && !/ و/.test(plain)
  }
}
