/**
 * Whether what the PC plays can be heard in the microphone at all. With headphones it cannot, and removing "all sound of
 * the PC" then removes the user instead: whole sentences were lost while a video or a game was playing. Only loudness is
 * compared: through speakers the microphone goes up and down together with the PC, and a person does not.
 */
const AUDIBLE = 0.02
/** 32 ms windows in one step of the comparison. */
const STEP = 6
/** Steps in one comparison, about 8 s in which the PC plays. */
const STEPS = 42
/** Sound needs this many steps at most from the mixer to the microphone. */
const LATE = 2
const ALIKE = 0.6
/** The pauses of a video count as well, in windows: that both fall silent together says the most. */
const PAUSE = 60
/** Quieter than this nothing of it could be taken for speech. */
const LEAST = 0.003

export function alike(a: readonly number[], b: readonly number[]): number {
  const mean = (x: readonly number[]): number => x.reduce((n, v) => n + v, 0) / Math.max(1, x.length)
  const [ma, mb] = [mean(a), mean(b)]
  let [ab, aa, bb] = [0, 0, 0]
  a.forEach((v, i) => { const [p, q] = [v - ma, b[i]! - mb]; ab += p * q; aa += p * p; bb += q * q })
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0
}

export class LeakGauge {
  private pc: number[] = []
  private mic: number[] = []
  private step: [number, number, number] = [0, 0, 0]
  private before = false
  private quiet = PAUSE + 1
  /** The sound of the PC reaches the microphone. */
  leaks = false

  reset(): void {
    this.pc = []
    this.mic = []
    this.step = [0, 0, 0]
    this.before = this.leaks = false
    this.quiet = PAUSE + 1
  }

  /** One window of the microphone without full echo removal, and how loud the PC is at that moment. */
  push(rms: number, pc: number): void {
    this.quiet = pc < AUDIBLE ? this.quiet + 1 : 0
    if (this.leaks || this.quiet > PAUSE) return
    const s = this.step
    s[0] += pc
    s[1] += rms
    if (++s[2] < STEP) return
    this.pc.push(Math.log(Math.max(AUDIBLE / 2, s[0] / STEP)))
    this.mic.push(Math.log(Math.max(1e-5, s[1] / STEP)))
    this.step = [0, 0, 0]
    if (this.pc.length < STEPS) return
    const middle = [...this.mic].sort((a, b) => a - b)[STEPS >> 1]!
    let most = 0
    for (let late = 0; late <= LATE; late++) most = Math.max(most, alike(this.pc.slice(0, STEPS - late), this.mic.slice(late)))
    const now = most >= ALIKE && middle >= Math.log(LEAST)
    // Twice in a row: once may be chance.
    this.leaks = now && this.before
    this.before = now
    this.pc = []
    this.mic = []
  }
}
