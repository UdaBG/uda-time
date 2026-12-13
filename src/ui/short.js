// The short version: the whole CV on one sheet, for somebody with ninety seconds.
// A native <dialog>, so focus, Escape and the backdrop come from the browser.
import { lockScroll } from '../core/scroll.js'
import { bus } from '../core/state.js'

export function initShort() {
  const dlg = document.querySelector('[data-short]')
  if (!dlg || typeof dlg.showModal !== 'function') {
    document.querySelectorAll('[data-short-open]').forEach((b) => (b.hidden = true))
    return
  }
  const open = () => {
    if (dlg.open) return
    dlg.showModal()
    dlg.scrollTop = 0
    // the page underneath holds still; the sheet scrolls by itself (it is marked
    // data-native-scroll, which is what lets the wheel and the finger through to it)
    lockScroll(true)
    bus.emit('sfx', 'paper')
  }
  document.querySelectorAll('[data-short-open]').forEach((b) => b.addEventListener('click', open))
  dlg.querySelectorAll('[data-short-close]').forEach((b) => b.addEventListener('click', () => dlg.close()))
  dlg.querySelector('[data-short-print]')?.addEventListener('click', () => window.print())
  // A click on the backdrop (the dialog element itself, outside its sheet) closes it, but only
  // a click that also began there. A text selection dragged past the sheet's edge ends on the
  // backdrop as well, and must not throw the sheet away.
  let onBackdrop = false
  dlg.addEventListener('pointerdown', (e) => (onBackdrop = e.target === dlg))
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg && onBackdrop) dlg.close()
    onBackdrop = false
  })
  dlg.addEventListener('close', () => lockScroll(false))
  // links inside the sheet that point into the page close it first
  dlg.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener('click', () => dlg.close()))
}
