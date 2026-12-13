// A small trailing dot. The native cursor stays (it is the usable one); this is the
// part of you that arrives slightly late, the way light does.
import { gsap } from '../core/scroll.js'
import { state } from '../core/state.js'

const TOOL_CURSORS = new Set(['crosshair', 'text', 'ew-resize', 'col-resize', 'grab', 'grabbing', 'move', 'not-allowed'])

export function initCursor() {
  const el = document.querySelector('[data-cursor]')
  if (!el || state.touch || state.reduced) return
  const label = el.querySelector('.cursor__label')
  const x = gsap.quickTo(el, 'x', { duration: 0.32, ease: 'power3.out' })
  const y = gsap.quickTo(el, 'y', { duration: 0.32, ease: 'power3.out' })
  let shown = false

  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return
      x(e.clientX)
      y(e.clientY)
      if (!shown) {
        shown = true
        gsap.set(el, { x: e.clientX, y: e.clientY })
        document.documentElement.classList.add('has-cursor')
      }
    },
    { passive: true },
  )
  document.addEventListener('pointerleave', () => document.documentElement.classList.remove('has-cursor'))
  document.addEventListener('pointerenter', () => shown && document.documentElement.classList.add('has-cursor'))

  document.addEventListener(
    'pointerover',
    (e) => {
      const t = e.target
      if (!(t instanceof Element)) return
      const interactive = t.closest('a, button, [role="button"], [data-hot], label, summary')
      const hinted = t.closest('[data-cursor-label]')
      const css = getComputedStyle(t).cursor
      el.classList.toggle('is-tool', TOOL_CURSORS.has(css))
      el.classList.toggle('is-link', !!interactive && !TOOL_CURSORS.has(css))
      const text = hinted?.dataset.cursorLabel || ''
      label.textContent = text
      el.classList.toggle('has-label', !!text)
    },
    { passive: true },
  )
  addEventListener('pointerdown', () => el.classList.add('is-down'), { passive: true })
  addEventListener('pointerup', () => el.classList.remove('is-down'), { passive: true })
}
