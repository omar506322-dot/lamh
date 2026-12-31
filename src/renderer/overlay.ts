import './styles.css'
import type { NexoraApi } from '@shared/contracts'

/**
 * Click-through layer: a halo around the mouse, which the host tints itself. It shows where the assistant is acting and what it is doing. Coordinates
 * arrive already relative to this window.
 */
const api = (window as unknown as { nexora: NexoraApi }).nexora
const root = document.getElementById('root')!
root.innerHTML = `<i class="pointer"></i><span class="doing" dir="auto"></span>`
const pointer = root.firstElementChild as HTMLElement
const doing = root.lastElementChild as HTMLElement
let hide: ReturnType<typeof setTimeout> | undefined

function hideAll() {
  pointer.classList.remove('on')
  doing.classList.remove('on')
}

api.on('pointer', ({ x, y, action }) => {
  clearTimeout(hide)
  if (action === 'done') return hideAll()
  pointer.classList.add('on')
  doing.classList.toggle('on', !!doing.textContent)
  // Beside the pointer, on whichever side has room.
  doing.style.transform = `translate(${x + 26 + doing.offsetWidth > innerWidth ? x - doing.offsetWidth - 14 : x + 26}px, ${Math.min(y + 14, innerHeight - 40)}px)`
  pointer.style.transform = `translate(${x}px, ${y}px)`
  if (action === 'click') {
    const ring = document.createElement('i')
    ring.className = 'ring'
    ring.style.left = `${x}px`
    ring.style.top = `${y}px`
    ring.addEventListener('animationend', () => ring.remove())
    root.append(ring)
  }
  hide = setTimeout(hideAll, 2500)
})
api.on('state', ({ state }) => {
  if (state === 'stopped' || state === 'idle') hideAll()
})
api.on('task', (task) => {
  const step = task.steps.findLast((s) => s.status === 'running')
  if (step) doing.textContent = step.title
})
