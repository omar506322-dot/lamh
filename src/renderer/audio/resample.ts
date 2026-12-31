/**
 * Streaming sample-rate conversion with a windowed-sinc low-pass, so nothing above the new Nyquist folds back into
 * speech. State carries over between blocks: a stream cut into any block sizes gives the same samples.
 */
export class Resampler {
  private readonly step: number
  private readonly cutoff: number
  private readonly half: number
  private history: Float32Array
  /** Position of the next output sample, in input samples, relative to the start of `history`. */
  private position: number

  constructor(from: number, to: number, taps = 24) {
    this.step = from / to
    this.cutoff = Math.min(1, to / from) * 0.94
    this.half = Math.ceil(taps / 2 / Math.min(1, to / from))
    this.history = new Float32Array(this.half)
    this.position = this.half
  }

  push(input: Float32Array): Float32Array {
    if (this.step === 1) return input.slice()
    const x = new Float32Array(this.history.length + input.length)
    x.set(this.history)
    x.set(input, this.history.length)
    const out = new Float32Array(Math.max(0, Math.ceil((x.length - this.half - this.position) / this.step)))
    let n = 0
    for (; this.position + this.half < x.length && n < out.length; this.position += this.step) {
      const centre = Math.floor(this.position)
      let sum = 0
      let norm = 0
      for (let k = centre - this.half + 1; k <= centre + this.half; k++) {
        const d = k - this.position
        const t = Math.PI * d * this.cutoff
        const w = (t === 0 ? 1 : Math.sin(t) / t) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (this.half + 1)))
        sum += w * (x[k] ?? 0)
        norm += w
      }
      out[n++] = sum / norm
    }
    const drop = Math.max(0, Math.floor(this.position) - this.half)
    this.history = x.slice(drop)
    this.position -= drop
    return out.subarray(0, n)
  }
}
