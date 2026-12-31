/** Playback: queued PCM without gaps, cut off within a few milliseconds, with honest reports of when it was heard. */

export interface PcmChunk { pcm: Float32Array; sampleRate: number; id: string; last: boolean }
export interface PlayerOptions {
  /** 'default' or a device id. */
  deviceId: string
  /** The first sample of this reply is leaving the speaker. */
  onStart(id: string): void
  onEnd(id: string, interrupted: boolean): void
  /** For tests. */
  context?: AudioContext
}
export interface Player {
  push(chunk: PcmChunk): void
  /** Silence now; everything queued is forgotten and reported as interrupted. */
  flush(): void
  /** RMS of what is audible. */
  level(): number
  close(): void
}

/** Chunks arrive over a network or from a synthesiser: a short head start hides small delays between them. */
const LEAD = 0.05
const FADE = 0.008

interface Reply { id: string; sources: Set<AudioBufferSourceNode>; started: boolean; complete: boolean; timer?: ReturnType<typeof setTimeout> }

export function rmsOfAnalyser(a: AnalyserNode): number {
  const x = new Float32Array(a.fftSize)
  a.getFloatTimeDomainData(x)
  let e = 0
  for (const s of x) e += s * s
  return Math.sqrt(e / x.length)
}

/** Sends output to the chosen device, or to the default one while the chosen one is unplugged. */
export function followOutput(target: { setSinkId(id: string): Promise<void> }, deviceId: string): () => void {
  if (deviceId === 'default') return () => undefined
  const apply = async (): Promise<void> => {
    const present = (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === 'audiooutput' && d.deviceId === deviceId)
    await target.setSinkId(present ? deviceId : '')
  }
  const run = (): void => void apply().catch(() => undefined)
  run()
  navigator.mediaDevices.addEventListener('devicechange', run)
  return () => navigator.mediaDevices.removeEventListener('devicechange', run)
}

export function createPlayer(o: PlayerOptions): Player {
  const ctx = o.context ?? new AudioContext({ latencyHint: 'interactive' })
  const analyser = new AnalyserNode(ctx, { fftSize: 512 })
  analyser.connect(ctx.destination)
  const unfollow = followOutput(ctx as unknown as { setSinkId(id: string): Promise<void> }, o.deviceId)
  let out = new GainNode(ctx)
  out.connect(analyser)
  let nextAt = 0
  const replies = new Map<string, Reply>()

  const latency = (): number => (ctx.outputLatency || 0) * 1000
  const finish = (r: Reply, interrupted: boolean): void => {
    clearTimeout(r.timer)
    if (replies.delete(r.id)) o.onEnd(r.id, interrupted)
  }
  const settle = (r: Reply): void => { if (r.complete && !r.sources.size) finish(r, false) }

  return {
    push({ pcm, sampleRate, id, last }) {
      let r = replies.get(id)
      if (!r) {
        r = { id, sources: new Set(), started: false, complete: false }
        replies.set(id, r)
      }
      const reply = r
      if (last) reply.complete = true
      if (pcm.length) {
        void ctx.resume()
        const buffer = new AudioBuffer({ length: pcm.length, sampleRate, numberOfChannels: 1 })
        buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0)
        const source = new AudioBufferSourceNode(ctx, { buffer })
        source.connect(out)
        const at = nextAt > ctx.currentTime ? nextAt : ctx.currentTime + LEAD
        nextAt = at + buffer.duration
        reply.sources.add(source)
        source.onended = () => {
          reply.sources.delete(source)
          // Rendered is not heard yet: the last samples are still on their way to the speaker.
          setTimeout(() => settle(reply), latency())
        }
        source.start(at)
        if (!reply.started) {
          reply.started = true
          reply.timer = setTimeout(() => o.onStart(id), (at - ctx.currentTime) * 1000 + latency())
        }
      }
      settle(reply)
    },
    flush() {
      const old = out
      out = new GainNode(ctx)
      out.connect(analyser)
      nextAt = 0
      // An immediate stop would click.
      old.gain.setValueAtTime(1, ctx.currentTime)
      old.gain.linearRampToValueAtTime(0, ctx.currentTime + FADE)
      for (const r of [...replies.values()]) {
        for (const s of r.sources) {
          s.onended = null
          s.stop(ctx.currentTime + FADE)
        }
        finish(r, true)
      }
      setTimeout(() => old.disconnect(), 50)
    },
    level: () => rmsOfAnalyser(analyser),
    close() {
      for (const r of [...replies.values()]) finish(r, true)
      unfollow()
      void ctx.close()
    }
  }
}
