// The director turns scroll position into one complete description of the stage.
// The story is a list of keys ("at this point of the page, the threads are THIS figure,
// with THESE numbers"); between two keys everything is interpolated, and the formation
// itself is blended on the GPU. Chapters can also push live overrides (the sync figure
// splitting the river when the visitor pulls the plug, for instance).
import { FORM } from './threads.js'
import { state, clamp, lerp, smooth } from '../core/state.js'
import { anchorY } from '../core/anchor.js'

export const BASE = {
  // formation
  stagger: 0.6,
  alpha: 0.4,
  width: 1.4,
  pulse: 0.9,
  hero: 1,
  density: 1.04, // share of the threads that are drawn (a little over 1 = all of them)
  // tunnel
  twist: 1,
  radMin: 1.6,
  radMax: 7.5,
  noise: 0.35,
  centerX: 0,
  centerY: 0,
  // river / lanes
  split: 0,
  splitGap: 0.82, // how far apart the river's two halves run when it is split
  bundleH: 0.9,
  bundleD: 0.7,
  laneCount: 6,
  laneGap: 0.52,
  laneSpread: 0.34,
  // knot / straight
  knotR: 1.35,
  order: 3.3,
  span: 16,
  mineY: 0, // straight: screen height of his own line, in viewport halves (0 = the middle)
  // cone
  coneAngle: 0.78,
  future: 1,
  past: 1,
  // rig: position in viewport halves (x: -1 left edge .. 1 right edge), rotation, scale
  x: 0,
  y: 0,
  z: 0,
  rx: 0,
  ry: 0,
  rz: 0,
  spin: 0,
  scale: 1,
  // camera + relativity
  fov: 40,
  camZ: 6,
  doppler: 1,
  tint: 0, // constant colour shift: -1 = red (the past), +1 = blue (the future)
  travel: 1,
  drift: 0.6,
  warp: 1,
  parallax: 1,
  // the figure in the hero
  figure: 0,
  smear: 1,
}

const NUMERIC = Object.keys(BASE)

export class Director {
  constructor() {
    this.keys = []
    this.live = {} // overrides pushed by chapters, applied after interpolation
    this.out = { ...BASE, a: FORM.FIELD, b: FORM.FIELD, mix: 0 }
    this.seg = -1
  }

  // key: { at: [selector, q] | [selector, f, o], form, p, ease?, ride? }
  //   [sel, q]     -> the point where the element is q of the way through the viewport
  //                   (0 = its top meets the viewport top, 1 = its bottom meets the viewport bottom)
  //   [sel, f, o]  -> element top + f * its height - o * viewport height
  // ride: [selector, f] pins the key's figure to a point of the document (element top +
  //   f * its height) instead of to the screen: it then scrolls with the page like any
  //   other content, which is how a figure is kept in the gap between two blocks of text.
  setStory(keys) {
    this.spec = keys
    this.measure()
  }

  // A latched stretch only ever plays forwards: once the visitor has taken it to some point,
  // scrolling back does not undo it. `latchP` (0..1 of the stretch) is the furthest reached.
  setLatch(fromAt, toAt) {
    this.latchSpec = [fromAt, toAt]
    this.latchP = this.latchP || 0
    this.measure()
  }

  measure() {
    if (!this.spec) return
    const out = []
    for (const k of this.spec) {
      const y = anchorY(k.at)
      if (y === null) continue
      let ride = null
      const pin = k.ride && document.querySelector(k.ride[0])
      if (pin) {
        const r = pin.getBoundingClientRect()
        ride = r.top + scrollY + k.ride[1] * r.height
      }
      out.push({ y, form: k.form, p: { ...BASE, ...k.p }, ease: k.ease || 'smooth', ride })
    }
    out.sort((m, n) => m.y - n.y)
    this.keys = out
    this.latch = null
    if (this.latchSpec) {
      const from = anchorY(this.latchSpec[0])
      const to = anchorY(this.latchSpec[1])
      if (from !== null && to !== null && to > from) this.latch = { from, to }
    }
  }

  at(y) {
    const keys = this.keys
    const o = this.out
    if (!keys.length) return o
    const page = y // where the page really is (the latch below may show an earlier or later moment)
    const L = this.latch
    if (L && this.latchP > 0 && y > L.from && y < L.to) {
      const high = L.from + Math.min(1, this.latchP) * (L.to - L.from)
      // coming back in from above, what was done is restored within a short stretch
      if (y < high) y = lerp(y, high, smooth(clamp((y - L.from) / (0.1 * (L.to - L.from)))))
    }
    let i = 0
    while (i < keys.length - 1 && keys[i + 1].y <= y) i++
    const k0 = keys[i]
    const k1 = keys[Math.min(i + 1, keys.length - 1)]
    let t = k1 === k0 ? 0 : clamp((y - k0.y) / Math.max(1, k1.y - k0.y))
    if (y < k0.y) t = 0
    const e = k1.ease === 'linear' ? t : smooth(t)
    for (const n of NUMERIC) o[n] = lerp(k0.p[n], k1.p[n], e)
    if (k0.ride !== null || k1.ride !== null) {
      // screen height of a point of the document, in viewport halves (+1 = top edge)
      const seen = (k) => (k.ride === null ? k.p.y : 1 - (2 * (k.ride - page)) / Math.max(1, state.h))
      o.y = lerp(seen(k0), seen(k1), e)
    }
    o.a = k0.form
    o.b = k1.form
    o.mix = k0.form === k1.form ? 0 : e
    // discrete values should not be interpolated through nonsense
    o.laneCount = e < 0.5 ? k0.p.laneCount : k1.p.laneCount
    for (const n in this.live) if (this.live[n] !== undefined) o[n] = this.live[n]
    if (state.reduced) {
      // with reduced motion nothing on the stage moves by itself: it changes only when the
      // page is scrolled
      o.travel = 0
      o.drift = 0
      o.warp = 0
      o.doppler = 0
    }
    this.seg = i
    return o
  }
}

export { FORM }
