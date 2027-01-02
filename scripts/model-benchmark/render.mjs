// Offline evaluator. All surfaces share the same orthographic cameras, lights and display transfer.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { PNG } from 'pngjs'
import { maps } from './maps.mjs'
import { materialPerception } from '@everlight/rendering/material'

import { extent, heightRangeM } from './context.mjs'
const saturate = (x) => Math.min(1, Math.max(0, x))
function light(x, y, z, r, g = r, b = r) {
  const a = Math.hypot(x, y, z)
  return { x: x / a, y: y / a, z: z / a, r, g, b }
}
// Floating point lat-long lighting map. Fixed studio sky, ground and softbox.
function studio() {
  const lamps = []
  const w = 12,
    h = 6
  for (let row = 0; row < h; row++)
    for (let col = 0; col < w; col++) {
      const theta = ((row + 0.5) * Math.PI) / h,
        phi = ((col + 0.5) * 2 * Math.PI) / w
      const x = Math.sin(theta) * Math.cos(phi),
        y = Math.sin(theta) * Math.sin(phi),
        z = Math.cos(theta)
      const area = (Math.sin(theta) * 2 * Math.PI ** 2) / (w * h)
      const top = 1.1 * Math.max(z, 0)
      const key = 15 * Math.max(0, -x * 0.7 + y * 0.55 + z * 0.45) ** 18
      const rim = 6 * Math.max(0, x * 0.95 + y * 0.18 + z * 0.22) ** 24
      lamps.push(
        light(
          x,
          y,
          z,
          area * (0.18 + top * 0.58 + key + rim * 0.58),
          area * (0.16 + top * 0.72 + key * 0.88 + rim * 0.7),
          area * (0.15 + top + key * 0.72 + rim),
        ),
      )
    }
  return lamps
}
const lighting = {
  diffuse: [light(-0.55, 0.35, 0.95, 1.75), light(0.55, -0.1, 0.95, 1.1), light(0.04, -0.75, 0.9, 0.8)],
  directional: [light(-0.85, 0.45, 0.28, 7.3, 6.85, 6.35), light(0.3, -0.4, 0.93, 0.78, 0.84, 0.99)],
  hdri: studio(),
}
function render(s, mode, angle = 0) {
  const { side: n, count, ao, color, metallic, normal, roughness } = s
  const vy = -Math.sin(angle),
    vz = Math.cos(angle)
  const lamps = lighting[mode].map((l) => {
    const h = Math.hypot(l.x, l.y + vy, l.z + vz)
    return {
      ...l,
      hx: l.x / h,
      hy: (l.y + vy) / h,
      hz: (l.z + vz) / h,
      f: (1 - saturate((vy * (l.y + vy) + vz * (l.z + vz)) / h)) ** 5,
    }
  })
  const target = new Float32Array(3 * count)
  for (let i = 0; i < count; i++) {
    const j = i * 3,
      nx = normal[j],
      ny = normal[j + 1],
      nz = normal[j + 2]
    const v = Math.max(0.001, ny * vy + nz * vz),
      a = Math.max(0.001, roughness[i] ** 2),
      aa = a * a,
      metal = metallic[i],
      gv = Math.sqrt(v * v * (1 - aa) + aa)
    let red = 0,
      green = 0,
      blue = 0
    const r = color[j],
      g = color[j + 1],
      b = color[j + 2]
    const fr = 0.04 * (1 - metal) + metal * r,
      fg = 0.04 * (1 - metal) + metal * g,
      fb = 0.04 * (1 - metal) + metal * b
    for (const l of lamps) {
      const p = nx * l.x + ny * l.y + nz * l.z
      if (p <= 0) continue
      const h = saturate(nx * l.hx + ny * l.hy + nz * l.hz)
      const d = a / (1 + (aa - 1) * h * h)
      const spec = (d * d * 0.5) / Math.max(1e-6, p * gv + v * Math.sqrt(p * p * (1 - aa) + aa))
      const kr = fr + (1 - fr) * l.f,
        kg = fg + (1 - fg) * l.f,
        kb = fb + (1 - fb) * l.f
      const dif = 1 - metal
      red += p * l.r * ((1 - kr) * dif * r + spec * kr)
      green += p * l.g * ((1 - kg) * dif * g + spec * kg)
      blue += p * l.b * ((1 - kb) * dif * b + spec * kb)
    }
    const f = (0.32 + 0.68 * saturate(ao[i])) / Math.PI
    target[j] = (red * f) / (1 + red * f)
    target[j + 1] = (green * f) / (1 + green * f)
    target[j + 2] = (blue * f) / (1 + blue * f)
  }
  return target
}
// Project each heightfield column back to front. Repeated tiles fill the oblique field of view.
function oblique(s) {
  const angle = (65 * Math.PI) / 180,
    n = s.side,
    rgb = render(s, 'directional', angle)
  const dest = new Float32Array(rgb.length)
  for (let x = 0; x < n; x++) {
    let lastY = -n,
      lastIndex = 0
    for (let i = -n; i < 2 * n; i++) {
      const q = ((i + n) % n) * n + x
      const y =
        n * 0.5 + (i + 0.5 - n * 0.5) * Math.cos(angle) - ((s.height[q] * n) / extent) * Math.sin(angle)
      for (let b = Math.max(0, Math.ceil(lastY - 0.5)); b < Math.min(n, y - 0.5); b++) {
        const t = (b + 0.5 - lastY) / (y - lastY)
        for (let c = 0; c < 3; c++)
          dest[3 * (b * n + x) + c] = (1 - t) * rgb[3 * lastIndex + c] + t * rgb[3 * q + c]
      }
      lastY = y
      lastIndex = q
    }
  }
  return dest
}
const transfer = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
function image(path, side, values, mode) {
  const components = mode === 'height' || mode === 'roughness' ? 1 : 3
  if (values?.length !== side * side * components || !values.every(Number.isFinite))
    throw Error('Invalid pixels for ' + mode)
  const png = new PNG({ width: side, height: side })
  for (let i = 0; i < side * side; i++) {
    for (let c = 0; c < 3; c++) {
      let v =
        mode === 'roughness'
          ? values[i]
          : mode === 'height'
            ? 0.5 + values[i] / heightRangeM
            : mode === 'normal'
              ? 0.5 + 0.5 * values[3 * i + c]
              : transfer(values[3 * i + c])
      png.data[4 * i + c] = Math.round(255 * saturate(v))
    }
    png.data[4 * i + 3] = 255
  }
  const buf = PNG.sync.write(png, { deflateLevel: 2 })
  // Keep the displayed map bytes intact. Chroma subsampling would blur tangent-space normals.
  const codec = ['height', 'normal', 'color', 'roughness'].includes(mode)
    ? ['-lossless', '-q', '25']
    : ['-q', '95']
  execFileSync('cwebp', ['-quiet', ...codec, '-m', '2', '-o', path, '--', '-'], { input: buf })
}
const [source, dest, ref] = process.argv.slice(2)
mkdirSync(dest, { recursive: true })
function captures(s) {
  return {
    width: s.side,
    height: s.side,
    ...Object.fromEntries(Object.keys(lighting).map((k) => [k, render(s, k)])),
  }
}
const s = maps(join(source, '512-0.f32'))
const current = captures(s)
if (ref) {
  const reference = captures(maps(join(ref, '512-0.f32')))
  const scores = Object.keys(lighting).map((light) =>
    materialPerception({ ...reference, light }, { ...current, light }),
  )
  writeFileSync(join(source, 'appearance.json'), JSON.stringify(scores, null, 2))
}
for (const n of [512, 1024]) {
  const data = n === 512 ? s : maps(join(source, '1024-0.f32'))
  const shot = n === 512 ? current : captures(data)
  for (const key of [
    'diffuse',
    'directional',
    'hdri',
    'color',
    'height',
    'roughness',
    'normal',
    'oblique',
  ]) {
    image(
      join(dest, n + '-' + key + '.webp'),
      n,
      key === 'oblique' ? oblique(data) : Object.hasOwn(lighting, key) ? shot[key] : data[key],
      key,
    )
  }
}
