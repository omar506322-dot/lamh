import type { BrainProvider, ChatMessage } from '@shared/contracts'
import { BrainError, postStream, splitDataUrl } from '../http'
import { type StreamRequest, stateFor } from '../types'

type Part = Record<string, unknown>
const inline = (url: string, displayName?: string): Part[] => {
  const parts = splitDataUrl(url)
  return parts ? [{ inlineData: { mimeType: parts.mime, data: parts.data, ...(displayName && { displayName }) } }] : []
}
/** Calls that came without an id get one of ours, which must not be sent back. */
const OWN_ID = 'nx-'

function toContents(messages: ChatMessage[], model: string): { role: 'user' | 'model'; parts: Part[] }[] {
  const out: { role: 'user' | 'model'; parts: Part[] }[] = []
  const push = (role: 'user' | 'model', parts: Part[]): void => {
    if (!parts.length) return
    const last = out.at(-1)
    if (last?.role === role) last.parts.push(...parts)
    else out.push({ role, parts })
  }
  // A function call is only accepted with the signature its model attached. Calls made by another model are retold as text.
  const signed = new Set<string>()
  for (const m of messages) {
    if (m.role === 'user') push('user', m.content.flatMap((p) => (p.type === 'text' ? [{ text: p.text }] : inline(p.dataUrl))))
    else if (m.role === 'assistant') {
      const parts = stateFor<Part[]>(m, 'gemini', model)
      if (parts) for (const c of m.toolCalls ?? []) signed.add(c.id)
      push('model', parts ?? [...(m.content ? [{ text: m.content }] : []), ...(m.toolCalls ?? []).map((c) => ({ text: `(called ${c.name} with ${JSON.stringify(c.args)})` }))])
    } else if (m.role === 'tool') {
      if (!signed.has(m.callId)) push('user', [{ text: `(result of ${m.name}: ${m.result})` }, ...(m.image ? inline(m.image) : [])])
      else push('user', [{
        functionResponse: {
          name: m.name,
          ...(!m.callId.startsWith(OWN_ID) && { id: m.callId }),
          response: { result: m.result, ...(m.image && { image: { $ref: 'screen' } }) },
          ...(m.image && { parts: inline(m.image, 'screen') })
        }
      }])
    }
  }
  return out
}

/** generateContent with streaming. The key travels in a header, never in the URL. */
export function createGemini(getKey: () => string, base = 'https://generativelanguage.googleapis.com/v1beta'): BrainProvider {
  let made = 0
  return {
    id: 'gemini',
    vision: true,
    async *stream(req: StreamRequest) {
      const system = req.messages.flatMap((m) => (m.role === 'system' ? [{ text: m.content }] : []))
      const body = {
        ...(system.length && { systemInstruction: { parts: system } }),
        contents: toContents(req.messages, req.model),
        ...(req.tools.length && { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] }),
        // 2.5 models take a token budget instead of a level; their default is fine.
        generationConfig: { maxOutputTokens: 32_000, ...(!req.model.startsWith('gemini-2') && { thinkingConfig: { thinkingLevel: req.effort ?? 'low' } }) }
      }
      const parts: Part[] = []
      let finish: string | undefined
      let usage: any
      for await (const event of postStream('gemini', `${base}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`, { 'x-goog-api-key': getKey() }, body, req.signal)) {
        if (event.error) throw new BrainError(event.error.code === 429 ? 'quota' : 'overloaded', 'Gemini لم يستطع إكمال الرد.', event.error.message)
        if (event.promptFeedback?.blockReason) throw new BrainError('refused', 'Gemini رفض هذا الطلب.', event.promptFeedback.blockReason)
        usage = event.usageMetadata ?? usage
        const candidate = event.candidates?.[0]
        for (const part of candidate?.content?.parts ?? []) {
          parts.push(part)
          if (part.functionCall) yield { toolCall: { id: part.functionCall.id ?? `${OWN_ID}${++made}`, name: part.functionCall.name, args: part.functionCall.args ?? {} } }
          else if (part.text && !part.thought) yield { text: part.text }
        }
        finish = candidate?.finishReason ?? finish
      }
      if (usage) {
        yield {
          usage: {
            provider: 'gemini', model: req.model,
            inputTokens: (usage.promptTokenCount ?? 0) + (usage.toolUsePromptTokenCount ?? 0), cachedTokens: usage.cachedContentTokenCount ?? 0,
            outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0)
          }
        }
      }
      if (!finish) throw new BrainError('network', 'انقطع الرد من Gemini.', 'the stream ended without a finish reason')
      if (finish !== 'STOP' && finish !== 'MAX_TOKENS') {
        const again = finish === 'MALFORMED_FUNCTION_CALL' || finish === 'UNEXPECTED_TOOL_CALL' || finish === 'MALFORMED_RESPONSE'
        throw new BrainError(again ? 'overloaded' : 'refused', again ? 'وصل رد Gemini غير مفهوم.' : 'Gemini رفض هذا الطلب.', finish)
      }
      yield { done: true, providerState: { provider: 'gemini', model: req.model, value: parts } }
    }
  }
}
