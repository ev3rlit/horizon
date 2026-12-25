import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWorld } from 'everlight-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { bins, skyline } from '../scripts/ridge/profile.mjs'
import { sites } from '../scripts/ridge/terrain.mjs'
import { json } from '../scripts/sequence/store.mjs'
const out = process.env.OUT ?? 'artifacts/ridge'

// Independent half-plane intersection at one bearing. No angular bins,
// sorting or eye-plane gradients from the implementation are reused.
function ray({ positions: p, indices }, eye, water, index) {
  const theta = (index * 2 * Math.PI) / bins
  const sx = Math.sin(theta),
    sz = -Math.cos(theta)
  let top = -Infinity
  for (let i = 0; i < indices.length; i += 3) {
    for (let k = i; k < i + 3; k++) {
      const a = indices[k] * 3,
        b = indices[k === i + 2 ? i : k + 1] * 3
      const ax = p[a] - eye[0],
        az = p[a + 2] - eye[2]
      const bx = p[b] - eye[0],
        bz = p[b + 2] - eye[2]
      const u = ax * sz - az * sx,
        v = bx * sz - bz * sx
      if (u * v > 0 || u === v) continue
      const t = u / (u - v)
      const r = (ax + (bx - ax) * t) * sx + (az + (bz - az) * t) * sz
      if (r <= 0) continue
      const elevation = p[a + 1] + (p[b + 1] - p[a + 1]) * t
      top = Math.max(top, (Math.max(elevation, water) - eye[1]) / r)
    }
  }
  return Math.atan(top)
}
const report = []
for (const site of sites) {
  const w = parseWorld(await readFile('examples/studio/worlds/' + site + '.json', 'utf8'))
  const { terrain: t } = await compileExample(w)
  const water = w.water?.level ?? -Infinity
  const r = { site, faces: t.indices.length / 3, views: [] }
  for (const { eye, id } of w.bookmarks.slice(0, 2)) {
    const profile = skyline(t, eye, water)
    let max = 0
    const rays = [
      0, 1, 37, 394, 792, 1543, 2048, 2050, 2304, 3054, 4095, 4096, 4097, 5215, 6144, 7172, 7628, 8187,
      8191,
    ]
    for (const k of rays) {
      const offset = Math.abs(Math.atan(profile[k]) - ray(t, eye, water, k))
      if (offset > 1e-7) console.log('ray mismatch', site, id, k, offset)
      max = Math.max(max, offset)
    }
    r.views.push({ id, eye, rays: rays.length, maximumRadians: max })
    console.log(site, id, max)
  }
  report.push(r)
}
const flat = {
  positions: Float32Array.of(-16000, -5, -16000, -16000, -5, 16000, 16000, -5, -16000, 16000, -5, 16000),
  indices: Uint32Array.of(0, 1, 2, 3, 2, 1),
}
const constant = skyline(flat, [0, 0, 0])
assert.ok(
  constant.every(
    (v, i) =>
      Math.abs(
        v +
          (5 *
            Math.max(
              Math.abs(Math.cos((i * 2 * Math.PI) / bins)),
              Math.abs(Math.sin((i * 2 * Math.PI) / bins)),
            )) /
            16000,
      ) < 1e-12,
  ),
)
assert.throws(() => skyline(flat, [0, 0, 0], 5))
assert.throws(() => skyline(flat, [16001, 0, 0]))
const wet = skyline(flat, [0, 1, 0], 0)
assert.ok(wet.every((v, i) => Math.abs(v - constant[i] * 0.2) < 1e-12))
await writeFile(join(out, 'geometry.json'), json(report))
assert.ok(report.every((r) => r.views.every((v) => v.maximumRadians < 1e-7)))
