// The Motion switch. The site honours the system's reduced-motion setting by itself; this is
// the same thing as a button, for anybody who wants the page to hold still (or who has that
// setting on and wants to see it move anyway). The choice is remembered, and the page is
// rebuilt in the chosen mode: the two modes differ from the first line of boot, so a reload
// is the honest way to go from one to the other.
import { state, MOTION_KEY } from '../core/state.js'

const RESUME = 'worldline:resume'

export function initMotion() {
  const btn = document.querySelector('[data-motion]')
  if (!btn) return
  const label = btn.querySelector('[data-motion-label]')
  try {
    localStorage.setItem(`${MOTION_KEY}:probe`, '1')
    localStorage.removeItem(`${MOTION_KEY}:probe`)
  } catch {
    btn.hidden = true // nowhere to keep the choice, so nothing to offer
    return
  }
  btn.setAttribute('aria-pressed', String(!state.reduced))
  if (label) label.textContent = state.reduced ? 'off' : 'on'
  btn.addEventListener('click', () => {
    try {
      localStorage.setItem(MOTION_KEY, state.reduced ? 'on' : 'off')
      sessionStorage.setItem(RESUME, state.chapter)
    } catch {
      return
    }
    location.reload()
  })
}

// After such a reload: the chapter the visitor was in when they flipped the switch.
export function resumeChapter() {
  try {
    const id = sessionStorage.getItem(RESUME)
    sessionStorage.removeItem(RESUME)
    return id
  } catch {
    return null
  }
}
