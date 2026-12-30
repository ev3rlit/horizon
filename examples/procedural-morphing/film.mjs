// node --import tsx examples/procedural-morphing/film.mjs [--proof]
// CPU studio for the numerical example. No browser, device or model files required.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { add, sub, cross, unit, mul, dot } from 'everlight-engine/geometry'
import { hose, controls } from './hose.ts'

const proof = process.argv.includes('--proof')
const dir = 'artifacts/procedural-morphing'
mkdirSync(dir, { recursive: true })
const W = proof ? 960 : 2160,
  H = (W * 5) / 8,
  pixels = Buffer.alloc(W * H * 4)
const depth = new Float32Array(W * H),
  background = Buffer.alloc(pixels.length)
const steps = 56,
  model = hose(0, steps, 0.109)
const mix = (a, b, t) => add(mul(a, 1 - t), mul(b, t))
const clamp = (v) => Math.max(0, Math.min(1, v))
const soft = (x, c, w) => Math.exp(-(((x - c) / w) ** 2))
const view = unit([0.58, 0.43, 1]),
  right = unit(cross([0, 1, 0], view)),
  up = cross(view, right)
const project = (p) => [
  W / 2 + dot(right, p) * W * 0.352,
  H * 0.49 - dot(up, p) * W * 0.352,
  dot(view, p),
]
const light = unit([-0.52, 1, 0.48])
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const u = x / W,
      v = y / H,
      i = 4 * (y * W + x)
    const d = 17 * (1 - v) + 10 * soft(u, 0.32, 0.44) - 12 * ((u - 0.5) ** 2 + (v - 0.6) ** 2)
    background.set([204 + d, 203 + d, 194 + d, 255], i)
  }
const pigments = [
  [12, 131, 136],
  [235, 163, 78],
  [49, 57, 61],
  [247, 213, 147],
  [10, 16, 20],
  [214, 87, 31],
]
function shade(n, material, ao) {
  const metal = material === 1 || material === 3,
    black = material === 2 || material === 4
  const nl = dot(n, light),
    nv = Math.abs(dot(n, view))
  const r = sub(mul(n, 2 * dot(n, view)), view)
  const stripe =
    soft(r[1], 0.65, 0.16) * 0.76 +
    soft(r[1], -0.49, 0.09) * 0.44 +
    soft(r[0], -0.83, 0.1) * 0.36 +
    soft(r[1], 0.14, 0.06) * 0.24
  const spec = metal
    ? stripe * 0.75
    : soft(dot(r, light), 1, 0.17) * 0.18 + stripe * (black ? 0.14 : 0.23)
  const base =
    (metal ? 0.28 + 0.54 * Math.abs(n[1]) + 0.51 * stripe : 0.55 + 0.46 * nl + 0.1 * n[1]) +
    0.12 * (1 - nv)
  return pigments[material].map(
    (v, i) =>
      ao * (v * base + (metal ? [126, 112, 94] : [221, 242, 255])[i] * (spec + 0.21 * (1 - nv) ** 3)),
  )
}
function triangle(a, b, c) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    ex = c[0] - a[0],
    ey = c[1] - a[1]
  const det = dx * ey - ex * dy
  if (Math.abs(det) < 1e-6) return
  const left = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))),
    right = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
  const top = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
    bottom = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const u = ((x - a[0]) * ey - (y - a[1]) * ex) / det,
        v = ((y - a[1]) * dx - (x - a[0]) * dy) / det,
        t = 1 - u - v
      if (u < 0 || v < 0 || t < 0) continue
      const i = y * W + x,
        z = t * a[2] + u * b[2] + v * c[2]
      if (z < depth[i]) continue
      depth[i] = z
      for (let k = 0; k < 3; k++)
        pixels[i * 4 + k] = Math.min(255, Math.max(0, t * a[k + 3] + u * b[k + 3] + v * c[k + 3]))
    }
}
// Corner UVs recover the original nine sections without guessing vertex order.
const rings = Array.from({ length: 9 }, () => Array(steps))
const { uv, corners } = model.surface
const lengths = [...new Set(uv.slice(0, 8 * steps * 6).map((v) => v[1]))].sort((a, b) => a - b)
for (let i = 0; i < 8 * steps * 6; i++) {
  const k = Math.round(uv[i][0] * steps) % steps
  rings[lengths.indexOf(uv[i][1])][k] = corners[i]
}
function draw(time) {
  const { distance, width, lift } = controls(time)
  const shape = model.frame(distance, width, lift)
  const rows = rings.map((ids) => ids.map((i) => sub(shape.positions[i], [1.19, 0.165, 0])))
  const centers = rows.map((r) => mul(r.reduce(add, [0, 0, 0]), 1 / steps))
  background.copy(pixels)
  depth.fill(-Infinity)
  // Soft floor contact under the actual deformed section centres.
  for (const [j, p] of centers.entries()) {
    const [x, y] = project([p[0] + 0.05, -0.36, p[2] - 0.04])
    const len = W * (0.038 + (p[1] + 0.36) * 0.096),
      hei = len * 0.45
    for (let yy = Math.max(0, Math.floor(y - 3 * hei)); yy < Math.min(H, y + 3 * hei); yy++) {
      const falloff = soft(yy, y, hei)
      for (let xx = Math.max(0, Math.floor(x - 3 * len)); xx < Math.min(W, x + 3 * len); xx++) {
        const i = 4 * (yy * W + xx),
          k = 1 - falloff * soft(xx, x, len) * (j === 0 || j === 8 ? 0.25 : 0.12)
        for (let c = 0; c < 3; c++) pixels[i + c] *= k
      }
    }
  }
  function strip(profile) {
    const grid = profile.map(([ring, material, ao = 1], j) =>
      ring.map((p, i) => {
        const along = sub(
          profile[Math.min(profile.length - 1, j + 1)][0][i],
          profile[Math.max(0, j - 1)][0][i],
        )
        const across = sub(ring[(i + 1) % steps], ring[(i + steps - 1) % steps])
        const raw = cross(across, along)
        const normal = Math.hypot(...raw) < 1e-12 ? view : unit(raw)
        return [...project(p), ...shade(normal, material, ao)]
      }),
    )
    for (let j = 1; j < grid.length; j++)
      for (let i = 0; i < steps; i++) {
        const k = (i + 1) % steps,
          a = grid[j - 1],
          b = grid[j]
        triangle(a[i], a[k], b[k])
        triangle(a[i], b[k], b[i])
      }
  }
  // Relief follows the engine surface. No second animation curve moves any ring.
  const skin = []
  for (let j = 0; j <= 480; j++) {
    const k = 1 + (6 * j) / 480,
      i = Math.min(6, Math.floor(k)),
      t = k - i
    const center = mix(centers[i], centers[i + 1], t)
    const groove = (0.5 + 0.5 * Math.cos((j * Math.PI) / 5)) ** 1.8
    const ring = rows[i].map((x, a) => mix(center, mix(x, rows[i + 1][a], t), 1 - 0.063 * groove))
    skin.push([ring, 0, (1 - 0.23 * groove) * (0.68 + 0.32 * clamp(Math.min(j, 480 - j) / 15))])
  }
  strip(skin)
  // Turned bronze end fittings, insulating collars, thread and hollow bore.
  for (const end of [0, 8]) {
    const side = end === 0 ? 1 : 7
    const base = centers[end],
      axis = unit(sub(centers[side], base))
    const rim = rows[end].map((p) => unit(sub(p, base)))
    const profile = []
    const band = (u, r, m, ao = 1, hex = false) => {
      const c = add(base, mul(axis, u))
      const circle = rim.map((v, i) =>
        add(
          c,
          mul(
            v,
            r * (hex ? 1 / Math.cos((((i * 2 * Math.PI) / steps) % (Math.PI / 3)) - Math.PI / 6) : 1),
          ),
        ),
      )
      profile.push([circle, m, ao])
    }
    band(0.11, 0.001, 4, 0.35)
    band(0.11, 0.069, 4, 0.35)
    band(-0.055, 0.069, 4, 0.65)
    band(-0.06, 0.071, 2)
    band(-0.06, 0.092, 3)
    band(-0.057, 0.098, 1)
    for (let i = 0; i < 6; i++) {
      band(-0.055 + i * 0.014, 0.098, 1, 0.71)
      band(-0.05 + i * 0.014, 0.104, 3)
      band(-0.046 + i * 0.014, 0.104, 1)
    }
    band(0.032, 0.097, 2)
    band(0.039, 0.099, 2)
    band(0.041, 0.121, 1, 0.8, true)
    band(0.049, 0.128, 3, 1, true)
    band(0.056, 0.129, 1, 1, true)
    band(0.121, 0.129, 1, 1, true)
    band(0.128, 0.127, 3, 1, true)
    band(0.133, 0.12, 1, 1, true)
    band(0.134, 0.104, 2)
    band(0.139, 0.11, 2)
    band(0.148, 0.12, 2)
    band(0.165, 0.12, 2)
    band(0.17, 0.116, 2)
    band(0.172, 0.119, 1)
    band(0.18, 0.124, 3)
    band(0.185, 0.124, 1)
    band(0.227, 0.124, 1)
    band(0.23, 0.122, 1)
    band(0.236, 0.122, 3)
    band(0.238, 0.124, 1)
    band(0.25, 0.124, 1)
    band(0.254, 0.121, 1)
    band(0.255, 0.119, 2)
    band(0.26, 0.117, 2)
    band(0.265, 0.119, 2)
    band(0.282, 0.119, 2)
    band(0.289, 0.116, 2)
    band(0.295, 0.108, 2, 0.75)
    band(0.296, 0.089, 4)
    strip(end === 0 ? profile : profile.reverse())
  }
  return pixels
}
if (proof) {
  for (const t of [0, 3.5, 7])
    writeFileSync(dir + '/hose-' + t + '.png', PNG.sync.write({ width: W, height: H, data: draw(t) }))
} else {
  const fps = 30
  const encoder = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      W + 'x' + H,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-vf',
      'scale=1440:900:flags=lanczos',
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      dir + '/hose.mp4',
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  )
  const done = once(encoder, 'exit')
  for (let i = 0; i < 10 * fps; i++)
    if (!encoder.stdin.write(Buffer.from(draw(i / fps)))) await once(encoder.stdin, 'drain')
  encoder.stdin.end()
  if ((await done)[0] !== 0) throw Error('encoding failed')
}
model.session.dispose()
