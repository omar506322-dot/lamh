/**
 * Is the mouse on the notch? Its window is larger than the shape and lets clicks through everywhere else. That used to
 * depend on a mouse hook, which Windows silently removes from a program that answers late, for instance when the memory
 * is full; from then on every click on "أوافق" went to the window behind it. Asking where the mouse is cannot be lost.
 */
interface Point { x: number; y: number }
export interface NotchSize { width: number; height: number }
interface Box { x: number; y: number; width: number; height: number }

const SIDE = 4
const BELOW = 6

/** The shape hangs from the middle of the top edge of its window. */
export const onNotch = (mouse: Point, window: Box, { width, height }: NotchSize): boolean =>
  Math.abs(mouse.x - (window.x + window.width / 2)) <= width / 2 + SIDE && mouse.y >= window.y && mouse.y <= window.y + Math.min(window.height, height + BELOW)

/** Near the notch it is looked at often enough to be there before a click; from far away the way takes longer than this. */
export function lookAgainIn(mouse: Point, window: Box): number {
  const dx = Math.max(window.x - mouse.x, 0, mouse.x - (window.x + window.width))
  const dy = Math.max(window.y - mouse.y, 0, mouse.y - (window.y + window.height))
  const away = Math.hypot(dx, dy)
  return away < 150 ? 25 : away < 700 ? 60 : 110
}

export function watchNotch({ mouse, window, onTouch, later = setTimeout }: { mouse: () => Point; /** null while the notch is hidden. */ window: () => Box | null; onTouch: (on: boolean) => void; later?: (fn: () => void, ms: number) => unknown }) {
  let size: NotchSize = { width: 132, height: 30 }
  let on = false
  let over = false
  function look(): void {
    if (over) return
    let wait = 250
    try {
      const box = window()
      const at = box && mouse()
      const now = !!box && !!at && onNotch(at, box, size)
      if (box && at) wait = lookAgainIn(at, box)
      if (now !== on) onTouch((on = now))
    } finally {
      // Whatever went wrong once, the next look comes: without it the notch could not be clicked any more.
      const timer = later(look, wait)
      if (timer && typeof timer === 'object' && 'unref' in timer) (timer as NodeJS.Timeout).unref()
    }
  }
  look()
  return {
    resize(next: NotchSize) { if (next.width > 0 && next.height > 0) size = next },
    /** A page that was loaded again has to be told once more. */
    forget() { on = false },
    stop() { over = true }
  }
}
