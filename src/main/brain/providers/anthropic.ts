import type { BrainProvider, ChatMessage } from '@shared/contracts'
import { BrainError, parseArgs, postStream, splitDataUrl } from '../http'
import { type StreamRequest, stateFor } from '../types'

type Block = Record<string, unknown> & { type: string }
const image = (url: string): Block[] => {
  const parts = splitDataUrl(url)
  return parts ? [{ type: 'image', source: { type: 'base64', media_type: parts.mime, data: parts.data } }] : []
}
const asObject = (args: unknown): unknown => (args && typeof args === 'object' && !Array.isArray(args) ? args : {})

function toMessages(messages: ChatMessage[], model: string): { role: 'user' | 'assistant'; content: Block[] }[] {
  const out: { role: 'user' | 'assistant'; content: Block[] }[] = []
  // All results of one round, and anything the user added meanwhile, belong in a single user message.
  const push = (role: 'user' | 'assistant', content: Block[]): void => {
    if (!content.length) return
    const last = out.at(-1)
    if (last?.role === role) last.content.push(...content)
    else out.push({ role, content })
  }
  for (const m of messages) {
    if (m.role === 'user') push('user', m.content.flatMap((p) => (p.type === 'text' ? [{ type: 'text', text: p.text }] : image(p.dataUrl))))
    else if (m.role === 'tool') push('user', [{ type: 'tool_result', tool_use_id: m.callId, content: [{ type: 'text', text: m.result }, ...(m.image ? image(m.image) : [])] }])
    else if (m.role === 'assistant') {
      push('assistant', stateFor<Block[]>(m, 'anthropic', model) ?? [
        ...(m.content.trim() ? [{ type: 'text', text: m.content }] : []),
        ...(m.toolCalls ?? []).map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: asObject(c.args) }))
      ])
    }
  }
  return out
}

/**
 * Messages API. Thinking blocks are bound to the exact conversation before them, so within a turn the agent only ever
 * appends; when it has to rewrite history it drops them (see forgetState).
 */
export function createAnthropic(getKey: () => string, base = 'https://api.anthropic.com/v1'): BrainProvider {
  return {
    id: 'anthropic',
    vision: true,
    async *stream(req: StreamRequest) {
      const body = {
        model: req.model,
        max_tokens: 32_000,
        stream: true,
        system: req.messages.flatMap((m) => (m.role === 'system' ? [{ type: 'text', text: m.content }] : [])),
        // Caches everything up to the newest block, so each step of a turn re-reads the earlier ones cheaply.
        cache_control: { type: 'ephemeral' },
        ...(req.tools.length && { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }),
        thinking: { type: 'adaptive' },
        output_config: { effort: req.effort ?? 'low' },
        messages: toMessages(req.messages, req.model)
      }
      const blocks: Block[] = []
      const json: string[] = []
      let stop: string | null = null
      let input = 0
      let cached = 0
      let output = 0
      let ended = false
      for await (const event of postStream('anthropic', `${base}/messages`, { 'x-api-key': getKey(), 'anthropic-version': '2026-10-21' }, body, req.signal)) {
        switch (event.type) {
          case 'message_start': {
            const u = event.message.usage ?? {}
            cached = u.cache_read_input_tokens ?? 0
            input = (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0)
            break
          }
          case 'content_block_start':
            blocks[event.index] = { ...event.content_block }
            json[event.index] = ''
            break
          case 'content_block_delta': {
            const block = blocks[event.index]!
            const d = event.delta
            if (d.type === 'text_delta') {
              block.text = `${block.text ?? ''}${d.text}`
              yield { text: d.text }
            } else if (d.type === 'input_json_delta') json[event.index] += d.partial_json
            else if (d.type === 'thinking_delta') block.thinking = `${block.thinking ?? ''}${d.thinking}`
            else if (d.type === 'signature_delta') block.signature = `${block.signature ?? ''}${d.signature}`
            break
          }
          case 'content_block_stop': {
            const block = blocks[event.index]
            if (block?.type === 'tool_use') block.input = parseArgs(json[event.index]!)
            break
          }
          case 'message_delta':
            stop = event.delta.stop_reason ?? stop
            output = event.usage?.output_tokens ?? output
            break
          case 'message_stop':
            ended = true
            break
          case 'error':
            throw new BrainError(event.error?.type === 'rate_limit_error' ? 'quota' : 'overloaded', 'Claude مشغول الآن.', `${event.error?.type}: ${event.error?.message}`)
        }
      }
      yield { usage: { provider: 'anthropic', model: req.model, inputTokens: input, cachedTokens: cached, outputTokens: output } }
      if (!ended) throw new BrainError('network', 'انقطع الرد من Claude.', 'the stream ended without message_stop')
      if (stop === 'refusal') throw new BrainError('refused', 'Claude رفض هذا الطلب.', 'refusal')
      const calls = stop === 'tool_use' ? blocks.filter((b) => b?.type === 'tool_use') : []
      for (const b of calls) yield { toolCall: { id: b.id as string, name: b.name as string, args: b.input } }
      // A call cut off by the length limit was not run, so it cannot be replayed: it would have no result.
      const kept = blocks.filter((b) => b && (b.type !== 'tool_use' || calls.includes(b)) && !(b.type === 'text' && !b.text)).map((b) => (b.type === 'tool_use' ? { ...b, input: asObject(b.input) } : b))
      yield { done: true, providerState: { provider: 'anthropic', model: req.model, value: kept } }
    }
  }
}
