// One shared, plain object. Everything on the page reads motion from here so the
// DOM, the WebGL scene and the sound all agree on how fast "now" is moving.

const mq = (q) => (typeof matchMedia === 'function' ? matchMedia(q).matches : false)

// dev only: ?reduced forces the reduced-motion paths without touching the OS setting
const forceReduced = !!import.meta.env?.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('reduced')

// The Motion switch in the top bar stores a choice here; it outranks the system setting
// either way.
export const MOTION_KEY = 'worldline:motion'
const motionChoice = (() => {
  try {
    return localStorage.getItem(MOTION_KEY)
  } catch {
    return null
  }
})()

export const state = {
  reduced: forceReduced || motionChoice === 'off' || (motionChoice !== 'on' && mq('(prefers-reduced-motion: reduce)')),
  touch: mq('(hover: none), (pointer: coarse)'),
  w: innerWidth,
  h: innerHeight,
  dpr: Math.min(devicePixelRatio || 1, 2),

  scroll: 0, // px
  limit: 1, // max scroll px
  progress: 0, // 0..1 down the page
  vel: 0, // px/s, smoothed, signed (+ = forward in the story)
  beta: 0, // |v| / c, 0..0.985
  gamma: 1, // Lorentz factor
  dir: 1,

  wall: 0, // seconds of wall-clock time spent on the page
  proper: 0, // seconds of the visitor's own (dilated) time
  peakBeta: 0,

  pointer: { x: innerWidth / 2, y: innerHeight / 2, nx: 0, ny: 0, sx: 0, sy: 0 },
  chapter: 'now',
  ready: false,
  sound: false,
  jumpUntil: 0, // performance.now() until which the page is being carried somewhere (a jump)
}

// "The speed of light" for this page, in pixels per second. Tuned so that a hard
// flick of a trackpad gets you to about 0.9c.
export const C = 7200

// Every failure on the page reports to one place. (The figure in chapter 03 shows the count.)
export const errors = {
  count: 0,
  report(err, where = 'page') {
    errors.count++
    console.error(`[worldline:${where}]`, err)
    bus.emit('error', errors.count)
  },
}

const listeners = new Map()
export const bus = {
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set())
    listeners.get(type).add(fn)
    return () => listeners.get(type)?.delete(fn)
  },
  emit(type, payload) {
    listeners.get(type)?.forEach((fn) => {
      try {
        fn(payload)
      } catch (err) {
        if (type === 'error') console.error(err)
        else errors.report(err, `bus:${type}`)
      }
    })
  },
}

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a, b, t) => a + (b - a) * t
export const smooth = (t) => t * t * (3 - 2 * t)
export const map = (v, a, b, c, d) => c + (d - c) * clamp((v - a) / (b - a))
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt))
