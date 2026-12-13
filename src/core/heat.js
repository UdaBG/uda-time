// Colour, by rule. Nothing on this site has a colour of its own: everything takes the
// colour of light from the moment the page is showing. Old light arrives redder, so the
// further back the playhead is, the further down the ramp from white-hot to ember; "now"
// is white-hot; what hasn't happened yet is blue. (The stops follow the colour a hot body
// glows at as it cools. They are a ramp, not a measurement.)
import { ORIGIN_T, FUTURE_SPAN } from '../story.js'

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const PAST = [
  [0, '#fff6ea'],
  [0.16, '#ffe6c4'],
  [0.38, '#ffc680'],
  [0.6, '#ffa24c'],
  [0.82, '#ff7a2e'],
  [1, '#ff5420'],
].map(([u, h]) => [u, hex(h)])
const FUTURE = [
  [0, '#fff6ea'],
  [0.35, '#e3ebff'],
  [1, '#a9c4ff'],
].map(([u, h]) => [u, hex(h)])

const STEPS = 96 // the ramp is sampled this finely; neighbouring steps are indistinguishable

function sample(stops, u) {
  for (let i = 0; i < stops.length - 1; i++) {
    const [u0, c0] = stops[i]
    const [u1, c1] = stops[i + 1]
    if (u <= u1) {
      const t = Math.min(1, Math.max(0, (u - u0) / (u1 - u0)))
      return c0.map((v, k) => v + (c1[k] - v) * t)
    }
  }
  return stops[stops.length - 1][1]
}

// t and now in fractional years. Returns a stable object per step: { key, rgb: [0..1 x3], css }
const cache = new Map()
export function heatAt(t, now) {
  const age = now - t
  const u = age >= 0 ? age / (now - ORIGIN_T) : age / (FUTURE_SPAN * 0.8)
  const key = Math.round(Math.max(-1, Math.min(1, u)) * STEPS)
  let out = cache.get(key)
  if (!out) {
    const c = key >= 0 ? sample(PAST, key / STEPS) : sample(FUTURE, -key / STEPS)
    out = { key, rgb: c.map((v) => v / 255), css: `rgb(${c.map((v) => Math.round(v)).join(' ')})` }
    cache.set(key, out)
  }
  return out
}
