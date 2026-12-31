/** Sample formats of the cloud voices, and loudness. */

export function toPcm16Base64(x: Float32Array): string {
  const v = new DataView(new ArrayBuffer(x.length * 2))
  for (let i = 0; i < x.length; i++) v.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), true)
  const bytes = new Uint8Array(v.buffer)
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

export function fromPcm16Base64(data: string): Float32Array {
  const s = atob(data)
  const out = new Float32Array(s.length >> 1)
  for (let i = 0; i < out.length; i++) {
    const u = s.charCodeAt(i * 2) | (s.charCodeAt(i * 2 + 1) << 8)
    out[i] = (u >= 0x8000 ? u - 0x10000 : u) / 32768
  }
  return out
}

/** RMS to a 0..1 meter: -60 dB is still, -10 dB is full. */
export const meter = (rms: number): number => (rms <= 0 ? 0 : Math.max(0, Math.min(1, (20 * Math.log10(rms) + 60) / 50)))
