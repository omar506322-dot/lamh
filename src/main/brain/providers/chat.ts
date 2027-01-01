import type { BrainProvider, BrainProviderId, ChatMessage } from '@shared/contracts'
import { BrainError, NAMES, parseArgs, postStream } from '../http'
import { type StreamRequest, stateFor } from '../types'

export interface Endpoint {
  url: string
  headers: Record<string, string>
  /** The name the server expects, when it differs from the one the app uses. */
  model?: string
  vision: boolean
}

function toMessages(messages: ChatMessage[], id: BrainProviderId, model: string, vision: boolean): unknown[] {
  const out: unknown[] = []
  // This format has no images in tool results: they follow in a user message once the round of results is complete.
  let pictures: string[] = []
  const flush = (): void => {
    if (pictures.length) out.push({ role: 'user', content: [{ type: 'text', text: '(the image returned by the tool)' }, ...pictures.map((url) => ({ type: 'image_url', image_url: { url } }))] })
    pictures = []
  }
  for (const m of messages) {
    if (m.role !== 'tool') flush()
    if (m.role === 'system') out.push({ role: 'system', content: m.content })
    else if (m.role === 'user') {
      const parts = m.content.filter((p) => p.type === 'text' || vision)
      out.push({ role: 'user', content: parts.every((p) => p.type === 'text') ? parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n') : parts.map((p) => (p.type === 'text' ? p : { type: 'image_url', image_url: { url: p.dataUrl } })) })
    } else if (m.role === 'assistant') {
      const details = stateFor<unknown[]>(m, id, model)
      out.push({
        role: 'assistant', content: m.content || null,
        ...(m.toolCalls?.length && { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args && typeof c.args === 'object' ? c.args : {}) } })) }),
        ...(details?.length && { reasoning_details: details })
      })
    } else {
      out.push({ role: 'tool', tool_call_id: m.callId, content: m.result })
      if (m.image && vision) pictures.push(m.image)
    }
  }
  flush()
  return out
}

/** Chat completions: OpenRouter, llama.cpp and Ollama. `extra` holds what only one of them understands. */
export function createChat(id: 'openrouter' | 'local', connect: (signal: AbortSignal) => Promise<Endpoint>, extra: (req: StreamRequest) => object, vision: () => boolean): BrainProvider {
  return {
    id,
    get vision() { return vision() },
    async *stream(req: StreamRequest) {
      const endpoint = await connect(req.signal)
      const body = {
        model: endpoint.model ?? req.model,
        messages: toMessages(req.messages, id, req.model, endpoint.vision),
        ...(req.tools.length && { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }),
        stream: true,
        stream_options: { include_usage: true },
        ...extra(req)
      }
      const calls = new Map<number, { id: string; name: string; args: string }>()
      const details: unknown[] = []
      let finish: string | undefined
      let usage: any
      let made = 0
      for await (const event of postStream(id, `${endpoint.url}/chat/completions`, endpoint.headers, body, req.signal)) {
        const choice = event.choices?.[0]
        const problem = event.error ?? choice?.error
        if (problem) throw new BrainError(problem.code === 429 ? 'quota' : id === 'local' ? 'local_failed' : 'overloaded', `${NAMES[id]} لم يستطع إكمال الرد.`, problem.message)
        usage = event.usage ?? usage
        const delta = choice?.delta
        if (delta?.content) yield { text: delta.content }
        if (delta?.reasoning_details) details.push(...delta.reasoning_details)
        for (const c of delta?.tool_calls ?? []) {
          // Tells the agent that the answer has begun, long before the call is complete.
          if (!calls.size) yield {}
          const call = calls.get(c.index ?? 0) ?? { id: '', name: '', args: '' }
          calls.set(c.index ?? 0, call)
          call.id ||= c.id ?? ''
          call.name ||= c.function?.name ?? ''
          call.args += c.function?.arguments ?? ''
        }
        finish = choice?.finish_reason ?? finish
      }
      if (usage) yield { usage: { provider: id, model: req.model, inputTokens: usage.prompt_tokens ?? 0, cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0 } }
      if (!finish) throw new BrainError(id === 'local' ? 'local_failed' : 'network', `انقطع الرد من ${NAMES[id]}.`, 'the stream ended without a finish reason')
      if (finish === 'content_filter') throw new BrainError('refused', `${NAMES[id]} رفض هذا الطلب.`, finish)
      // Cut off by the length limit: the last call may be incomplete, so none of them runs.
      if (finish !== 'length') for (const c of calls.values()) if (c.name) yield { toolCall: { id: c.id || `call_${++made}_${Date.now()}`, name: c.name, args: parseArgs(c.args) } }
      yield { done: true, providerState: { provider: id, model: req.model, value: details } }
    }
  }
}
