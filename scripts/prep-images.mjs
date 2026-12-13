// Usage: node scripts/prep-images.mjs <srcDir> <outDir>
// Converts the supplied photos to web formats. Cutout is trimmed to its alpha bounding box.
import sharp from 'sharp'
import path from 'node:path'
import fs from 'node:fs/promises'

const [, , srcDir, outDir] = process.argv
if (!srcDir || !outDir) { console.error('usage: prep-images <srcDir> <outDir>'); process.exit(1) }
await fs.mkdir(outDir, { recursive: true })

const MAP = [
  ['1000077589.png', 'cutout', { cutout: true }],
  ['Udapfp.jpg', 'studio', {}],
  ['1000078397.png', 'origin', {}],
  ['1000078395.png', 'rail', {}],
  ['1000078391.png', 'mountain', {}],
  ['1000078389.png', 'ocean', {}],
  ['1000078393.png', 'truck', {}],
]

for (const [file, name, opt] of MAP) {
  const src = path.join(srcDir, file)
  let img = sharp(src, { failOn: 'error' }).rotate()
  const meta = await img.metadata()
  if (opt.cutout) {
    const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let x0 = info.width, y0 = info.height, x1 = 0, y1 = 0
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const a = data[(y * info.width + x) * 4 + 3]
      if (a > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    }
    const pad = 4
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad)
    x1 = Math.min(info.width - 1, x1 + pad); y1 = Math.min(info.height - 1, y1 + pad)
    const region = { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
    console.log(name, 'alpha bbox', region, 'of', info.width, 'x', info.height)
    img = sharp(src).extract(region)
    await img.clone().webp({ quality: 92, alphaQuality: 100, effort: 6 }).toFile(path.join(outDir, `${name}.webp`))
    await img.clone().png({ compressionLevel: 9 }).toFile(path.join(outDir, `${name}.png`))
  } else {
    await img.clone().webp({ quality: 84, effort: 6 }).toFile(path.join(outDir, `${name}.webp`))
    await img.clone().jpeg({ quality: 84, mozjpeg: true }).toFile(path.join(outDir, `${name}.jpg`))
  }
  const out = await sharp(path.join(outDir, `${name}.webp`)).metadata()
  const st = await fs.stat(path.join(outDir, `${name}.webp`))
  console.log(`${name}: ${meta.width}x${meta.height} -> ${out.width}x${out.height} webp ${(st.size / 1024).toFixed(0)}kB`)
}
