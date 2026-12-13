// Transport. The page is a timeline, so it can be played like one: the round button in the
// dock plays it, and from then on L plays forward (press again to go faster), J plays
// backward and K stops. Any scroll input takes the controls back.
// Playing moves the real scroll position, so everything that reacts to speed still does.
//
// The three keys are live only while the transport is engaged: it is engaged by using the
// play button and let go by scrolling by hand. Single letters that drove the page from a cold
// start would fire for anyone whose speech software types what it hears.
import { state, bus, clamp } from '../core/state.js'
import { lenis } from '../core/scroll.js'

const BASE = 520 // px per second at 1×: slow enough to read the big lines on the way past
const MAX = 4

// Only text entry counts as typing: a slider or a checkbox in one of the figures must not
// swallow J, K and L.
const NOT_TEXT = /^(range|checkbox|radio|button|submit|reset|color|file|image)$/i
const typing = (el) => {
  if (!(el instanceof Element)) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  return el.tagName === 'INPUT' && !NOT_TEXT.test(el.type)
}
const onPlayButton = (e) => e.target instanceof Element && e.target.closest('[data-play]') !== null

export function initShuttle() {
  const btn = document.querySelector('[data-play]')
  const label = document.querySelector('[data-play-speed]')
  const dock = document.querySelector('[data-dock]')
  let speed = 0 // multiples of BASE, signed
  let pos = 0
  let engaged = false // the transport has been taken up: J, K and L are live

  const reflect = () => {
    // while the transport is engaged, the dock says which keys drive it
    dock?.classList.toggle('is-playing', engaged)
    if (!btn) return
    btn.setAttribute('aria-pressed', String(speed !== 0))
    btn.classList.toggle('is-on', speed !== 0)
    btn.classList.toggle('is-back', speed < 0)
    if (label) label.textContent = speed === 0 ? '' : `${speed < 0 ? '−' : ''}${Math.abs(speed)}×`
  }
  const set = (v) => {
    if (v === speed) return
    if (speed === 0) pos = state.scroll
    speed = v
    reflect()
    bus.emit('sfx', v === 0 ? 'tick' : 'tock')
  }
  const forward = () => set(speed > 0 ? Math.min(MAX, speed * 2) : 1)
  const back = () => set(speed < 0 ? Math.max(-MAX, speed * 2) : -1)
  const stop = () => set(0)
  const blocked = () => !state.ready || document.querySelector('dialog[open]') !== null

  bus.on('tick', (dt) => {
    if (!speed) return
    if (blocked()) return stop()
    // somebody else moved the page (the scrollbar, say): carry on from there
    if (Math.abs(pos - state.scroll) > 120) pos = state.scroll
    pos = clamp(pos + speed * BASE * dt, 0, state.limit)
    if (lenis) lenis.scrollTo(pos, { immediate: true, force: true })
    else window.scrollTo(0, pos)
    if ((speed > 0 && pos >= state.limit - 1) || (speed < 0 && pos <= 0)) stop()
  })
  // A jump (a chapter on the timeline, the name in the top bar) outranks playback: playing on
  // would cancel it one frame in.
  bus.on('jump', stop)

  const engage = (on) => {
    if (engaged === on) return
    engaged = on
    reflect()
  }
  btn?.addEventListener('click', () => {
    engage(true)
    speed ? stop() : forward()
  })

  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (k === 'l' || k === 'j' || k === 'k') {
      // (with the play button focused they work straight away: that is the button's own keyboard)
      if (!engaged && !onPlayButton(e)) return
      // a held key is one press, not a ramp to full speed
      if (e.repeat || blocked()) return
      engage(true)
      if (k === 'l') forward()
      else if (k === 'j') back()
      else stop()
    }
    // (Space on the play button is that button's own click; stopping here as well would let
    // the click start it again. Every other scrolling key lets go, wherever the focus is.)
    else if (/^(Arrow|Page|Home|End| )/.test(k) && !(k === ' ' && onPlayButton(e))) handBack()
  })
  // scrolling by hand takes the controls back, and lets the transport go
  const handBack = () => {
    if (speed) stop()
    engage(false)
  }
  addEventListener('wheel', handBack, { passive: true })
  // (and a tap on the play button is the button's business too: its click decides)
  addEventListener('touchstart', (e) => onPlayButton(e) || handBack(), { passive: true })
  document.querySelector('[data-dock-track]')?.addEventListener('pointerdown', handBack)

  reflect()
  return { stop, get speed() { return speed } }
}
