/**
 * Short-lived credentials for the cloud voices. The saved API key is used here, in the main process, and nowhere else.
 * Whether a paid or budgeted request is allowed is decided by the caller (cost.assertAllowed) before calling this.
 */

export interface RealtimeTool { name: string; description: string; parameters: object }
export interface RealtimeCredentials {
  token: string
  model: string
  expiresAt: number
  /** What the token was minted for: OpenAI's `session`, or Gemini's `setup`. */
  session: Record<string, unknown>
}

const SERVICE = { openai: 'OpenAI', gemini: 'Google' }

async function post(service: keyof typeof SERVICE, url: string, headers: Record<string, string>, body: object): Promise<Record<string, unknown>> {
  const name = SERVICE[service]
  let response: Response
  try {
    // A redirect would carry the key to another address.
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000), redirect: 'error' })
  } catch {
    throw new Error(`تعذّر الوصول إلى خدمة ${name}. تأكد من اتصال الإنترنت.`)
  }
  const text = await response.text()
  if (response.ok) return JSON.parse(text) as Record<string, unknown>
  // Google answers a wrong key with 400, not 401.
  if ([401, 403].includes(response.status) || /api[ _]key not valid/i.test(text)) throw new Error(`مفتاح ${name} غير صحيح أو لا يملك الصلاحية. راجعه في الإعدادات.`)
  if (response.status === 402 || /insufficient_quota/.test(text)) throw new Error(`لا يوجد رصيد في حساب ${name}.`)
  if (response.status === 429) throw new Error(`بلغنا حد الاستخدام لدى ${name}. حاول بعد قليل.`)
  throw new Error(`رفض ${name} فتح جلسة صوت (HTTP ${response.status}).`)
}

const missing = (service: keyof typeof SERVICE): Error => new Error(`لا يحتوي رد ${SERVICE[service]} على رمز جلسة.`)

export async function mintOpenAIRealtime(o: {
  apiKey: string
  model: string
  voice?: string
  speed: number
  instructions: string
  tools: RealtimeTool[]
  /** A stable id that says nothing about the person, e.g. a random UUID kept in the settings folder. */
  safetyId?: string
}): Promise<RealtimeCredentials> {
  const session = {
    type: 'realtime',
    model: o.model,
    instructions: o.instructions,
    audio: {
      input: {
        // Turns are detected and committed by the client: this transcriber does not work with server-side detection.
        transcription: { model: 'gpt-live-transcribe', languages: ['ar', 'en'] },
        turn_detection: null,
        // Chromium already removed noise and echo.
        noise_reduction: null
      },
      output: { ...(o.voice && { voice: o.voice }), speed: o.speed }
    },
    tools: o.tools.map((t) => ({ type: 'function', ...t })),
    tool_choice: 'auto'
  }
  const made = await post('openai', 'https://api.openai.com/v1/realtime/client_secrets', {
    authorization: `Bearer ${o.apiKey}`, ...(o.safetyId && { 'OpenAI-Safety-Identifier': o.safetyId })
  }, { expires_after: { anchor: 'created_at', seconds: 60 }, session })
  if (typeof made['value'] !== 'string' || typeof made['expires_at'] !== 'number') throw missing('openai')
  return { token: made['value'], model: o.model, expiresAt: made['expires_at'] * 1000, session }
}

export function geminiSetup(o: { model: string; voice?: string; instructions: string; tools: RealtimeTool[]; vocabulary?: string[] }): Record<string, unknown> {
  return {
    model: `models/${o.model}`,
    generationConfig: { responseModalities: ['AUDIO'], ...(o.voice && { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: o.voice } } } }) },
    systemInstruction: { parts: [{ text: o.instructions }] },
    ...(o.tools.length && { tools: [{ functionDeclarations: o.tools.map(({ parameters, ...t }) => ({ ...t, parametersJsonSchema: parameters })) }] }),
    // Without the languages a short Arabic sentence may come back in Persian or Urdu letters.
    inputAudioTranscription: { languageCodes: ['ar', 'en'], ...(o.vocabulary?.length && { customVocabulary: o.vocabulary.slice(0, 100) }) },
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} }
  }
}

export async function mintGeminiLive(o: { apiKey: string; model: string; setup: Record<string, unknown> }): Promise<RealtimeCredentials> {
  const expiresAt = Date.now() + 30 * 60_000
  const made = await post('gemini', 'https://generativelanguage.googleapis.com/v1beta/auth_tokens', { 'x-goog-api-key': o.apiKey }, {
    uses: 1,
    expireTime: new Date(expiresAt).toISOString(),
    newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
    bidiGenerateContentSetup: o.setup,
    // Without a mask Google ignores the client's setup message altogether, and with it the handle that resumes a session.
    fieldMask: Object.keys(o.setup).join(',')
  })
  if (typeof made['name'] !== 'string') throw missing('gemini')
  return { token: made['name'], model: o.model, expiresAt, session: o.setup }
}
