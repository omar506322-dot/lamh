import type { Settings, ToolRegistry } from '@shared/contracts'
import { BrainError, errorFor } from './http'
import { SYSTEM_PROMPT } from './prompt'
import { toWire, wireName } from './tools'
import type { VoiceCredentials } from './types'

const MINUTE = 60_000

async function mint(provider: 'openai' | 'gemini', url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000), redirect: 'error' })
  } catch (e) {
    throw new BrainError('network', 'ما قدرت أوصل لخدمة الصوت السحابية. تأكد من الإنترنت.', e instanceof Error ? e.message : String(e))
  }
  const text = await response.text()
  if (!response.ok) throw errorFor(provider, response.status, text, response.headers.get('retry-after'))
  return JSON.parse(text)
}

/** The session is fixed inside the token, so the page that uses it cannot change the instructions or the tools (Gemini) and need not send them (both). */
export async function mintVoice(provider: 'openai-realtime' | 'gemini-live', key: string, settings: Settings, registry: ToolRegistry, memories: string[]): Promise<VoiceCredentials> {
  const specs = registry.list()
  const toolNames = Object.fromEntries(specs.map((s) => [wireName(s.name), s.name]))
  const base = `${SYSTEM_PROMPT}\n\nIn this session your words are heard, not read: keep them short, and never read out links, file paths or symbols.`
  const instructions = memories.length ? `${base}\n\nKnown about the user:\n${memories.map((m) => `- ${m}`).join('\n')}` : base
  const voice = settings.voice.voiceId[provider]
  if (provider === 'openai-realtime') {
    const model = settings.voice.openaiModel
    const session = {
      type: 'realtime', model, instructions,
      audio: {
        input: { transcription: { model: 'gpt-live-transcribe' }, turn_detection: { type: 'semantic_vad', create_response: true, interrupt_response: true } },
        output: { ...(voice && { voice }), speed: settings.voice.speed }
      },
      tools: specs.map((s) => ({ type: 'function', ...toWire(s) })), tool_choice: 'auto'
    }
    const made = await mint('openai', 'https://api.openai.com/v1/realtime/client_secrets', { authorization: `Bearer ${key}` }, { expires_after: { anchor: 'created_at', seconds: 60 }, session })
    return { token: made.value, model, expiresAt: made.expires_at * 1000, session, toolNames }
  }
  const model = settings.voice.geminiModel
  const session = {
    model: `models/${model}`,
    generationConfig: { responseModalities: ['AUDIO'], ...(voice && { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }) },
    systemInstruction: { parts: [{ text: instructions }] },
    tools: [{ functionDeclarations: specs.map(toWire).map(({ parameters, ...t }) => ({ ...t, parametersJsonSchema: parameters })) }],
    inputAudioTranscription: {}, outputAudioTranscription: {}, sessionResumption: {}, contextWindowCompression: { slidingWindow: {} }
  }
  const expiresAt = Date.now() + 30 * MINUTE
  const made = await mint('gemini', 'https://generativelanguage.googleapis.com/v1beta/auth_tokens', { 'x-goog-api-key': key }, {
    uses: 1, expireTime: new Date(expiresAt).toISOString(), newSessionExpireTime: new Date(Date.now() + MINUTE).toISOString(), bidiGenerateContentSetup: session
  })
  return { token: made.name, model, expiresAt, session, toolNames }
}
