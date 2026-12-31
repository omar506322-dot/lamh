/**
 * Speech detector for the cloud voices: loudness against a noise floor that follows the room. The microphone signal
 * has already been cleaned by Chromium's noise suppression, so loudness is enough to know when somebody talks; the
 * local voice uses Silero in its own process instead.
 */
export class EnergyDetector {
  private floor = 0.002
  private speaking = false

  /** 0..1; higher hears quieter speech. */
  constructor(public sensitivity = 0.5) {}

  /** `level` is the RMS of one 32 ms window. */
  push(level: number): boolean {
    // Falls fast in every gap between words, rises slowly: speech has gaps, a fan does not.
    this.floor = Math.max(0.0002, level < this.floor ? this.floor + (level - this.floor) * 0.3 : this.floor * 1.01)
    const ratio = 5 - 3 * this.sensitivity
    const least = 0.012 - 0.009 * this.sensitivity
    const threshold = Math.max(least, this.floor * ratio)
    // Word endings are quieter than word beginnings.
    this.speaking = level > (this.speaking ? threshold * 0.6 : threshold)
    return this.speaking
  }
}
