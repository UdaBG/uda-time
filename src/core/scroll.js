// Scroll is the engine of the whole piece: it is the visitor's velocity through time.
// Lenis smooths it, GSAP's ticker is the single clock, and every frame we derive
// beta (v/c) and gamma (the Lorentz factor) that the rest of the site reacts to.
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { state, bus, C, clamp, damp } from './state.js'

gsap.registerPlugin(ScrollTrigger)
// A reload always starts at "now". ScrollTrigger otherwise hands scroll restoration back to
// the browser, which then puts the page mid-story underneath the loader.
ScrollTrigger.clearScrollMemory('manual')

export let lenis = null

export function initScroll() {
  if (!state.reduced) {
    lenis = new Lenis({
      lerp: 0.085,
      wheelMultiplier: 0.95,
      touchMultiplier: 1.5,
      autoRaf: false,
      anchors: false,
      // nested scrollers inside the toys keep their own native scroll
      prevent: (node) => node.closest?.('[data-native-scroll]') != null,
    })
    lenis.on('scroll', ScrollTrigger.update)
  }

  gsap.ticker.lagSmoothing(0)

  let lastY = scrollY
  let lastT = performance.now()
  let rawVel = 0

  gsap.ticker.add((time) => {
    lenis?.raf(time * 1000)

    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000))
    lastT = now

    const y = scrollY
    rawVel = (y - lastY) / dt
    lastY = y

    state.scroll = y
    state.limit = Math.max(1, document.documentElement.scrollHeight - innerHeight)
    state.progress = clamp(y / state.limit)
    state.vel = damp(state.vel, rawVel, 9, dt)
    // at rest means at rest: don't let the smoothing trail off for seconds after a stop
    if (rawVel === 0 && Math.abs(state.vel) < 4) state.vel = 0
    if (Math.abs(state.vel) > 2) state.dir = state.vel > 0 ? 1 : -1

    const beta = clamp(Math.abs(state.vel) / C, 0, 0.985)
    state.beta = state.reduced ? 0 : beta
    state.gamma = 1 / Math.sqrt(1 - state.beta * state.beta)
    if (state.beta > state.peakBeta) state.peakBeta = state.beta

    if (state.ready && !document.hidden) {
      state.wall += dt
      // time dilation: the faster you move through the page, the slower your own clock runs
      state.proper += dt / state.gamma
    }

    bus.emit('tick', dt)
  })

  // Handled in the event itself: the browser sends resize at most once per frame, and before
  // that frame's callbacks, so the stage is re-allocated ahead of this frame's render. Put off
  // to requestAnimationFrame it would clear the canvas after the render: the stage blinks.
  const onResize = () => {
    state.w = innerWidth
    state.h = innerHeight
    state.dpr = Math.min(devicePixelRatio || 1, 2)
    bus.emit('resize')
  }
  addEventListener('resize', onResize, { passive: true })
  // A window dragged to a screen of another pixel density changes devicePixelRatio without
  // sending a resize, and the stage's buffer is sized by it.
  const watchDensity = () => {
    const mq = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`)
    mq.addEventListener?.(
      'change',
      () => {
        onResize()
        watchDensity()
      },
      { once: true }
    )
  }
  watchDensity()

  addEventListener(
    'pointermove',
    (e) => {
      const p = state.pointer
      p.x = e.clientX
      p.y = e.clientY
      p.nx = (e.clientX / state.w) * 2 - 1
      p.ny = (e.clientY / state.h) * 2 - 1
    },
    { passive: true },
  )

  return lenis
}

export function scrollTo(target, opts = {}) {
  // A jump is announced: whatever is driving the page lets go (the transport), and nothing
  // mistakes the ground flown over for ground the visitor has been through (chapter 03).
  state.jumpUntil = performance.now() + (lenis ? (opts.duration ?? 1.6) * 1000 : 0) + 120
  bus.emit('jump')
  if (lenis) lenis.scrollTo(target, { duration: 1.6, easing: (t) => 1 - Math.pow(1 - t, 4), ...opts })
  else {
    const y = typeof target === 'number' ? target : target.getBoundingClientRect().top + scrollY + (opts.offset || 0)
    scrollTo2(y)
  }
}
function scrollTo2(y) {
  window.scrollTo({ top: y, behavior: 'auto' })
}

export function lockScroll(lock) {
  if (lenis) lock ? lenis.stop() : lenis.start()
  document.documentElement.classList.toggle('is-locked', lock)
}

// Progress (0..1) of an element travelling through the viewport.
// mode 'cover': 0 when its top hits the viewport top, 1 when its bottom hits the viewport bottom
//               (the natural progress of a tall section with a sticky child)
// mode 'pass':  0 when its top enters at the viewport bottom, 1 when its bottom leaves at the top
export function progressOf(el, mode = 'cover') {
  const r = el.getBoundingClientRect()
  if (mode === 'cover') {
    const span = r.height - state.h
    return span <= 0 ? clamp(-r.top / Math.max(1, r.height)) : clamp(-r.top / span)
  }
  return clamp((state.h - r.top) / (state.h + r.height))
}

export { gsap, ScrollTrigger }
