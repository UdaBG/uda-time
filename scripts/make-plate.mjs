// Builds the "plate" for the hero: how much light each point of the portrait sends.
//
//   node scripts/make-plate.mjs
//
// The hero does not show the photograph itself. It shows single arrivals of light, and this
// file decides how many arrive from where. A straight luminance map would not do: his shirt
// is the brightest thing in the picture and his hair is nearly as dark as the room, so the
// tones are re-lit here: a soft key light on the face, local contrast kept, and a rim so
// the outline of dark hair survives against a dark background.
//
//   R = density of arrivals (0..1)     G = silhouette (alpha)     B = plain luminance
import sharp from 'sharp'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const SRC = path.join(here, '../src/assets/img/cutout.png')
const OUT = path.join(here, '../src/assets/img/plate.webp')

const FACE = { x: 0.37, y: 0.33 } // where the key light falls, as a share of the picture (from the top-left)

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

const { data, info } = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
const W = info.width
const H = info.height
const N = W * H

const lum = new Float32Array(N)
const alpha = new Float32Array(N)
for (let i = 0; i < N; i++) {
  const a = data[i * 4 + 3] / 255
  alpha[i] = a
  lum[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255
}

const blur = async (f32, sigma) => {
  const u8 = Buffer.alloc(N)
  for (let i = 0; i < N; i++) u8[i] = Math.round(clamp(f32[i]) * 255)
  const { data: out, info: o } = await sharp(u8, { raw: { width: W, height: H, channels: 1 } }).blur(sigma).raw().toBuffer({ resolveWithObject: true })
  const res = new Float32Array(N)
  for (let i = 0; i < N; i++) res[i] = out[i * o.channels] / 255
  return res
}

// local mean of the subject only, so the empty background does not drag the edges down
const la = new Float32Array(N)
for (let i = 0; i < N; i++) la[i] = lum[i] * alpha[i]
// the outline: a solid version of the silhouette (curly hair is full of holes), shrunk a little
const solid = new Float32Array(N)
for (let i = 0; i < N; i++) solid[i] = alpha[i] > 0.35 ? 1 : 0
const [bl, ba, hull] = await Promise.all([blur(la, 11), blur(alpha, 11), blur(await blur(solid, 7), 2)])

const density = new Float32Array(N)
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x
    const a = alpha[i]
    if (a < 0.02) continue
    // key light: full on the face and the fist under it, falling away down the shirt
    const dx = (x / W - FACE.x) * (W / H)
    const dy = y / H - FACE.y
    const key = 1 - smooth(0.1, 0.72, Math.hypot(dx, dy))
    // small differences (a face) are kept; the big one (pale shirt, dark hair) is what the light re-balances
    const detail = lum[i] - bl[i] / Math.max(ba[i], 0.05)
    let t = Math.pow(lum[i], 1.3) * (0.2 + 1.08 * key) + 1.05 * detail * (0.3 + 0.7 * key)
    t = clamp(t, 0, 0.9)
    // rim: a thin line of light just inside the outline (not along the bottom, where the frame cut him)
    const inFrame = smooth(0, 14, H - 1 - y) * smooth(0, 6, x) * smooth(0, 6, W - 1 - x)
    const rim = smooth(0.93, 0.62, hull[i]) * inFrame
    density[i] = a * Math.max(0.025 + t, rim * 0.34)
  }
}

const out = Buffer.alloc(N * 3)
for (let i = 0; i < N; i++) {
  out[i * 3] = Math.round(clamp(density[i]) * 255)
  out[i * 3 + 1] = Math.round(alpha[i] * 255)
  out[i * 3 + 2] = Math.round(lum[i] * alpha[i] * 255)
}
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).webp({ quality: 92, smartSubsample: false }).toFile(OUT)
console.log(`plate ${W}x${H} -> ${path.relative(process.cwd(), OUT)}`)
