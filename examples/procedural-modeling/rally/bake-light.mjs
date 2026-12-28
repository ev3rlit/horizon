// Offline only. Use the original 2K Radiance files listed in lighting/sources.json.
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { FloatType, DataUtils } from 'three'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const src = process.argv[2],
  dest = process.argv[3]
assert.ok(src && dest, 'Expected a directory containing the two HDRIs and a new output directory')
mkdirSync(dest)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const meta = {}
for (const [style, id, scale, rotation, keyX, keyY, radius, background] of [
  ['studio', 'studio_small_09', 6500, -1.42, 1237, 357, 0.19, 0.7],
  ['outdoor', 'industrial_sunset_02', 26500, -1.85, 1228, 499, 0.012, 3.5],
]) {
  const bytes = readFileSync(join(src, id + '.hdr'))
  const { width, height, data } = new HDRLoader()
    .setDataType(FloatType)
    .parse(Uint8Array.from(bytes).buffer)
  assert.ok(width === 2048 && height === 1024 && data.length === width * height * 4)
  const packed = Buffer.alloc(width * height * 8)
  const pi = Math.PI,
    lon = (x) => ((x + 0.5) / width - 0.5) * 2 * pi,
    polar = (y) => ((y + 0.5) * pi) / height
  const phi = lon(keyX),
    theta = polar(keyY)
  let extracted = 0,
    shoulder = 0,
    maximum = 0
  // Integrate the selected softbox/disc above its local surround into a separate shadow caster.
  for (let y = 0; y < height; y++) {
    const t = polar(y),
      sin = Math.sin(t),
      cos = Math.cos(t),
      omega = (sin * 2 * pi * pi) / (width * height)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      let rgb = [data[i], data[i + 1], data[i + 2]]
      assert.ok(rgb.every((x) => Number.isFinite(x) && x >= 0))
      const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
      const alignment = Math.cos(lon(x) - phi) * sin * Math.sin(theta) + cos * Math.cos(theta)
      if (alignment >= Math.cos(radius) && lum > background) {
        extracted += (lum - background) * omega * alignment * scale
        rgb = rgb.map((v) => (v * background) / lum)
      }
      const peak = Math.max(...rgb) * scale
      // Keep hue and order in a bounded development exposure, never silently clamp the HDR source.
      const high = peak > 40000 ? 40000 + 24000 * (1 - Math.exp(-(peak - 40000) / 24000)) : peak
      if (peak !== high) shoulder++
      maximum = Math.max(high, maximum)
      const gain = peak > 0 ? (scale * high) / peak : 0
      for (let c = 0; c < 3; c++) packed.writeUInt16LE(DataUtils.toHalfFloat(rgb[c] * gain), 2 * (i + c))
      packed.writeUInt16LE(0x3c00, 2 * (i + 3))
    }
  }
  assert.ok(extracted > 0 && maximum < 65000)
  const direction = [
    -Math.sin(phi + rotation) * Math.sin(theta),
    -Math.cos(theta),
    -Math.cos(phi + rotation) * Math.sin(theta),
  ]
  const gzip = gzipSync(packed, { level: 9 })
  writeFileSync(join(dest, style + '.rgba16f.gz'), gzip)
  meta[style] = {
    id,
    author: 'Sergej Majboroda',
    license: 'CC0',
    page: 'https://polyhaven.com/a/' + id,
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/' + id + '_2k.hdr',
    width,
    height,
    bytes: packed.length,
    source: hash(bytes),
    converter: hash(readFileSync(new URL(import.meta.url))),
    raw: hash(packed),
    gzip: hash(gzip),
    encoding: 'linear-sRGB-D65-RGBA16F-LE',
    calibration: 'relative',
    scale,
    rotation,
    shoulder,
    maximum,
    key: { keyX, keyY, radius, background, illuminance: extracted, direction },
  }
  console.log(style, extracted, maximum, shoulder, gzip.length)
}
writeFileSync(join(dest, 'sources.json'), JSON.stringify(meta, null, 2) + '\n')
