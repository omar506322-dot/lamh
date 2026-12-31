/**
 * The body of the notch. Its size follows springs, and its lower edge is a string: the user's voice plucks it from the
 * middle and the ripple travels outwards. The loop sleeps as soon as everything has settled, so an idle notch costs nothing.
 */
export interface Pose { width: number; height: number; radius: number }

const POINTS = 41
const EAR = 9
const MARGIN = 26 // room for the ears and the glow around the shape

class Spring {
  v = 0
  constructor(public x: number, public to = x) {}
  step(dt: number, stiffness: number, damping: number) {
    this.v += ((this.to - this.x) * stiffness - this.v * damping) * dt
    this.x += this.v * dt
  }
  get still() {
    return Math.abs(this.to - this.x) < 0.1 && Math.abs(this.v) < 1
  }
  settle() {
    this.x = this.to
    this.v = 0
  }
}

export class NotchShape {
  private readonly w: Spring
  private readonly h: Spring
  private readonly r: Spring
  private readonly y = new Float32Array(POINTS)
  private readonly vy = new Float32Array(POINTS)
  private mic = 0
  private out = 0
  private glow = 0
  private colour = '#4d8dff'
  private phase = 0
  private raf = 0
  private last = 0
  private readonly ctx: CanvasRenderingContext2D
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')

  constructor(private readonly canvas: HTMLCanvasElement, private readonly body: HTMLElement, start: Pose) {
    this.ctx = canvas.getContext('2d')!
    this.w = new Spring(start.width)
    this.h = new Spring(start.height)
    this.r = new Spring(start.radius)
    this.wake()
  }

  to(p: Pose) {
    this.w.to = p.width
    this.h.to = p.height
    this.r.to = p.radius
    if (this.calm.matches) for (const s of [this.w, this.h, this.r]) s.settle()
    this.wake()
  }
  tint(colour: string) {
    this.colour = colour
    this.wake()
  }
  voice(level: { mic: number; out: number }) {
    this.mic = Math.max(this.mic, level.mic)
    this.out = Math.max(this.out, level.out)
    if (level.mic > 0.01 || level.out > 0.01) this.wake()
  }
  contains(x: number, y: number) {
    const cx = this.canvas.clientWidth / 2
    return Math.abs(x - cx) <= this.w.x / 2 + 4 && y <= this.h.x + 6
  }

  private wake() {
    if (this.raf) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    // Fixed small steps keep the springs stable when a frame is late.
    let left = Math.min(0.05, (now - this.last) / 1000)
    this.last = now
    while (left > 0) {
      const dt = Math.min(left, 1 / 240)
      left -= dt
      // Growing overshoots a little, like something with weight; shrinking does not.
      const damping = this.h.to > this.h.x ? 27 : 36
      this.w.step(dt, 330, damping)
      this.h.step(dt, 330, damping)
      this.r.step(dt, 330, 36)
      this.pluck(dt)
    }
    const level = Math.max(this.mic, this.out)
    this.glow += (level - this.glow) * 0.18
    this.mic *= 0.8
    this.out *= 0.8
    this.draw()
    const moving = !this.w.still || !this.h.still || !this.r.still || level > 0.004 || this.glow > 0.004 || this.y.some((v) => Math.abs(v) > 0.05)
    if (moving) this.raf = requestAnimationFrame(this.frame)
    else {
      this.raf = 0
      for (const s of [this.w, this.h, this.r]) s.settle()
      this.y.fill(0)
      this.vy.fill(0)
      this.draw()
    }
  }

  private pluck(dt: number) {
    if (this.calm.matches) return
    const { y, vy } = this
    const mid = (POINTS - 1) / 2
    this.phase += dt * (this.mic >= this.out ? 34 : 21)
    const push = Math.sin(this.phase) * Math.max(this.mic, this.out * 0.8) * 5200
    for (let i = 1; i < POINTS - 1; i++) {
      const near = Math.exp(-((i - mid) ** 2) / 10)
      const tension = (y[i - 1]! + y[i + 1]! - 2 * y[i]!) * 9000
      vy[i]! += (tension - y[i]! * 160 + push * near) * dt
      vy[i]! *= 1 - 7 * dt
    }
    for (let i = 1; i < POINTS - 1; i++) y[i] = Math.max(-7, Math.min(7, y[i]! + vy[i]! * dt))
  }

  private draw() {
    const { ctx, canvas } = this
    const d = devicePixelRatio
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    if (canvas.width !== Math.round(cw * d)) canvas.width = Math.round(cw * d)
    if (canvas.height !== Math.round(ch * d)) canvas.height = Math.round(ch * d)
    ctx.setTransform(d, 0, 0, d, 0, 0)
    const w = this.w.x
    const h = this.h.x
    const r = Math.min(this.r.x, h / 2)
    const l = (cw - w) / 2
    ctx.clearRect(l - MARGIN * 2, 0, w + MARGIN * 4, h + MARGIN * 2)

    const edge = new Path2D()
    const x0 = l + r
    const span = w - 2 * r
    edge.moveTo(l, h - r)
    edge.quadraticCurveTo(l, h, x0, h)
    for (let i = 1; i < POINTS; i++) edge.lineTo(x0 + (span * i) / (POINTS - 1), h + this.y[i]!)
    edge.quadraticCurveTo(l + w, h, l + w, h - r)

    ctx.fillStyle = '#000'
    ctx.beginPath()
    ctx.moveTo(l - EAR, 0)
    ctx.quadraticCurveTo(l, 0, l, EAR)
    ctx.lineTo(l, h - r)
    ctx.quadraticCurveTo(l, h, x0, h)
    for (let i = 1; i < POINTS; i++) ctx.lineTo(x0 + (span * i) / (POINTS - 1), h + this.y[i]!)
    ctx.quadraticCurveTo(l + w, h, l + w, h - r)
    ctx.lineTo(l + w, EAR)
    ctx.quadraticCurveTo(l + w, 0, l + w + EAR, 0)
    ctx.closePath()
    // Light first, body on top: the glow comes from behind the notch. Layered strokes instead of a blur filter.
    if (this.glow > 0.004) {
      const fade = ctx.createLinearGradient(l, 0, l + w, 0)
      fade.addColorStop(0, this.colour + '00')
      fade.addColorStop(0.2, this.colour)
      fade.addColorStop(0.8, this.colour)
      fade.addColorStop(1, this.colour + '00')
      ctx.strokeStyle = fade
      const reach = 34 * (0.5 + this.glow)
      for (let i = 1; i <= 12; i++) {
        ctx.globalAlpha = Math.min(1, this.glow * 1.8) * 0.055
        ctx.lineWidth = (reach * i) / 12
        ctx.stroke(edge)
      }
      ctx.globalAlpha = 1
    }
    ctx.fill()
    ctx.globalAlpha = 0.45 + Math.min(0.55, this.glow * 2)
    ctx.strokeStyle = this.colour
    ctx.lineWidth = 1.5
    ctx.stroke(edge)
    ctx.globalAlpha = 1

    this.body.style.width = `${w}px`
    this.body.style.height = `${h}px`
  }

  dispose() {
    cancelAnimationFrame(this.raf)
  }
}
