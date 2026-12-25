// Bake once from the two CC0 scans. No original maps are decoded at runtime.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const root = 'examples/studio/assets/virtual/'
const out = root + 'multiscale/'
const check = process.argv.includes('--check')
if (!check) await mkdir(out, { recursive: true })
async function save(name, bytes) {
  if (check) assert.ok(bytes.equals(await readFile(out + name)), name)
  else await writeFile(out + name, bytes)
  console.log(name, bytes.length)
}
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const s = i / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
})
const srgb = (v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))
const quantize = (v, step) => Math.min(255, Math.round(v / step) * step)
const y = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b
for (const name of ['coastal_cliff_04', 'coast_land_rocks_02']) {
  function decode(channel, side) {
    const rgb = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        root + name + '-' + channel + '.jpg',
        '-vf',
        'scale=' + side + ':' + side + ':flags=area',
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { maxBuffer: 64 * 1024 * 1024 },
    )
    assert.equal(rgb.length, side * side * 3)
    return rgb
  }
  const color = decode('color', 4096)
  const base = new PNG({ width: 512, height: 512 })
  const fine = new Float32Array(2048 ** 2)
  // Average in linear space. Each 8x8 source block yields one RGB texel
  // and sixteen measurements of the rock's original luminance.
  for (let j = 0; j < 512; j++)
    for (let i = 0; i < 512; i++) {
      let r = 0,
        g = 0,
        b = 0
      for (let v = 0; v < 8; v++)
        for (let u = 0; u < 8; u++) {
          const k = ((j * 8 + v) * 4096 + i * 8 + u) * 3
          const a = linear[color[k]],
            d = linear[color[k + 1]],
            c = linear[color[k + 2]]
          r += a
          g += d
          b += c
          fine[(j * 4 + (v >> 1)) * 2048 + i * 4 + (u >> 1)] += y(a, d, c) / 4
        }
      base.data.set([srgb(r / 64), srgb(g / 64), srgb(b / 64), 255], (j * 512 + i) * 4)
    }
  await save(name + '-base.png', PNG.sync.write(base, { colorType: 2 }))
  // R8 stores signed log2 gain around neutral 128. Match bilinear GPU
  // sampling at fine texel centres, including the wrap at the UV seam.
  const luminance = (i, j) => {
    const k = ((j & 511) * 512 + (i & 511)) * 4
    return y(linear[base.data[k]], linear[base.data[k + 1]], linear[base.data[k + 2]])
  }
  const detail = Buffer.alloc(fine.length)
  for (let j = 0; j < 2048; j++)
    for (let i = 0; i < 2048; i++) {
      const x = (i + 0.5) / 4 - 0.5,
        z = (j + 0.5) / 4 - 0.5
      const l = Math.floor(x),
        t = Math.floor(z),
        u = x - l,
        v = z - t
      const low =
        (1 - v) * ((1 - u) * luminance(l, t) + u * luminance(l + 1, t)) +
        v * ((1 - u) * luminance(l, t + 1) + u * luminance(l + 1, t + 1))
      const stops = Math.log2((fine[j * 2048 + i] + 0.001) / (low + 0.001))
      // DataTextures have flipY=false, the base image uses flipY=true.
      detail[(2047 - j) * 2048 + i] = Math.min(255, Math.max(0, 128 + Math.round(16 * stops)))
    }
  await save(name + '-detail.r8.bin', gzipSync(detail, { level: 9 }))
  const normal = decode('normal', 1024),
    arm = decode('arm', 1024)
  const material = Buffer.alloc(1024 ** 2 * 4)
  for (let j = 0; j < 1024; j++)
    for (let i = 0; i < 1024; i++) {
      const k = (j * 1024 + i) * 3
      material.set(
        [
          quantize(normal[k], 4),
          quantize(normal[k + 1], 4),
          quantize(arm[k], 8),
          quantize(arm[k + 1], 8),
        ],
        ((1023 - j) * 1024 + i) * 4,
      )
    }
  await save(name + '-surface.rgba.bin', gzipSync(material, { level: 9 }))
}
