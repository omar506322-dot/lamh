/** Runs on the audio thread: mixes the microphone to mono, resamples to 16 kHz and posts 32 ms windows. */
import { Resampler } from './resample'

declare const sampleRate: number
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void

const WINDOW = 512

class Capture extends AudioWorkletProcessor {
  private readonly resampler = new Resampler(sampleRate, 16000)
  private window = new Float32Array(WINDOW)
  private filled = 0

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0]
    const first = channels?.[0]
    if (!first) return true
    const mono = new Float32Array(first.length)
    for (const c of channels!) for (let i = 0; i < mono.length; i++) mono[i]! += c[i]! / channels!.length
    for (const s of this.resampler.push(mono)) {
      this.window[this.filled++] = s
      if (this.filled < WINDOW) continue
      this.port.postMessage(this.window, [this.window.buffer])
      this.window = new Float32Array(WINDOW)
      this.filled = 0
    }
    return true
  }
}

registerProcessor('nexora-capture', Capture)
