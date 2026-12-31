import type { ChatMessage } from '@shared/contracts'

const IMAGE_TOKENS = 1500
/** Rough on purpose: Arabic takes about one token per two to three characters, JSON and English less. */
const tokensIn = (s: string): number => Math.ceil(s.length / 2.8)
export function estimate(messages: readonly ChatMessage[]): number {
  let n = 0
  for (const m of messages) {
    if (m.role === 'user') for (const p of m.content) n += p.type === 'text' ? tokensIn(p.text) : IMAGE_TOKENS
    else if (m.role === 'tool') n += tokensIn(m.result) + (m.image ? IMAGE_TOKENS : 0)
    else n += tokensIn(m.content) + (m.role === 'assistant' && m.toolCalls ? tokensIn(JSON.stringify(m.toolCalls)) : 0)
  }
  return n
}

/** Signed reasoning is only valid after exactly the messages and tools it was made with. After a rewrite it has to go. */
export function forgetState(messages: ChatMessage[]): void {
  for (const m of messages) if (m.role === 'assistant') delete m.providerState
}

const BOX = /<untrusted source="([^"]*)">[\s\S]*<\/untrusted>/
/**
 * Makes room without losing what was done: first the data of older results goes (their verdict and summary stay), then the
 * oldest rounds become one line each. The request itself and the latest round are never touched. Returns true if it changed anything.
 */
export function compact(messages: ChatMessage[], budget: number): boolean {
  if (estimate(messages) <= budget) return false
  const lastRound = messages.findLastIndex((m) => m.role === 'assistant')
  let changed = false
  for (let i = 0; i < lastRound && estimate(messages) > budget; i++) {
    const m = messages[i]!
    if (m.role !== 'tool' || (!m.image && !BOX.test(m.result))) continue
    messages[i] = { role: 'tool', callId: m.callId, name: m.name, result: m.result.replace(BOX, '(older data from $1 removed; call the tool again if you need it)') }
    changed = true
  }
  const first = messages.findIndex((m) => m.role === 'assistant')
  if (estimate(messages) > budget && first >= 0 && lastRound > first) {
    const old = messages.slice(first, lastRound)
    const lines = old.flatMap((m) =>
      m.role === 'tool' ? [`- ${m.name}: ${m.result.split('\n').slice(0, 2).join(' ').slice(0, 160)}`]
        // What the user added on the way must survive word for word.
        : m.role === 'user' ? m.content.flatMap((p) => (p.type === 'text' ? [`- the user added: ${p.text}`] : [])) : [])
    messages.splice(first, old.length, { role: 'user', content: [{ type: 'text', text: `(Earlier in this turn, shortened:\n${lines.join('\n')})` }] })
    changed = true
  }
  if (changed) forgetState(messages)
  return changed
}
