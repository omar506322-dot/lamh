import type { BrainProvider, ChatMessage } from '@shared/contracts'
import { BrainError, parseArgs, postStream } from '../http'
import { type StreamRequest, stateFor } from '../types'

const toInput = (messages: ChatMessage[], model: string): unknown[] =>
  messages.flatMap((m): unknown[] => {
    switch (m.role) {
      case 'system': return []
      case 'user': return [{ role: 'user', content: m.content.map((p) => (p.type === 'text' ? { type: 'input_text', text: p.text } : { type: 'input_image', image_url: p.dataUrl, detail: 'auto' })) }]
      case 'assistant': {
        // Reasoning items have to come back untouched, together with the calls they led to.
        const items = stateFor<unknown[]>(m, 'openai', model)
        if (items) return items
        return [
          ...(m.content ? [{ role: 'assistant', content: [{ type: 'output_text', text: m.content }] }] : []),
          ...(m.toolCalls ?? []).map((c) => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args ?? {}) }))
        ]
      }
      case 'tool': return [{ type: 'function_call_output', call_id: m.callId, output: m.image ? [{ type: 'input_text', text: m.result }, { type: 'input_image', image_url: m.image, detail: 'auto' }] : m.result }]
    }
  })

/** Responses API, stateless (store: false): nothing is kept on the provider's side. */
export function createOpenAI(getKey: () => string, base = 'https://api.openai.com/v1'): BrainProvider {
  return {
    id: 'openai',
    vision: true,
    async *stream(req: StreamRequest) {
      const body = {
        model: req.model,
        instructions: req.messages.flatMap((m) => (m.role === 'system' ? [m.content] : [])).join('\n\n'),
        input: toInput(req.messages, req.model),
        tools: req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })),
        reasoning: { effort: req.effort ?? 'low' },
        max_output_tokens: 32_000,
        store: false,
        stream: true
      }
      const items: unknown[] = []
      for await (const event of postStream('openai', `${base}/responses`, { authorization: `Bearer ${getKey()}` }, body, req.signal)) {
        switch (event.type) {
          case 'response.output_text.delta':
          case 'response.refusal.delta':
            yield { text: event.delta }
            break
          case 'response.output_item.done':
            items.push(event.item)
            if (event.item.type === 'function_call' && event.item.status !== 'incomplete') yield { toolCall: { id: event.item.call_id, name: event.item.name, args: parseArgs(event.item.arguments) } }
            break
          case 'response.failed':
          case 'error': {
            const problem = event.response?.error ?? event
            throw new BrainError(/rate_limit/.test(problem.code ?? '') ? 'quota' : 'overloaded', 'OpenAI لم يستطع إكمال الرد.', `${problem.code}: ${problem.message}`)
          }
          case 'response.incomplete':
          case 'response.completed': {
            if (event.response.incomplete_details?.reason === 'content_filter') throw new BrainError('refused', 'OpenAI رفض هذا الطلب.', 'content_filter')
            const usage = event.response.usage
            if (usage) yield { usage: { provider: 'openai', model: req.model, inputTokens: usage.input_tokens, cachedTokens: usage.input_tokens_details?.cached_tokens ?? 0, outputTokens: usage.output_tokens } }
            yield { done: true, providerState: { provider: 'openai', model: req.model, value: items } }
            return
          }
        }
      }
      throw new BrainError('network', 'انقطع الرد من OpenAI.', 'the stream ended without a final event')
    }
  }
}
