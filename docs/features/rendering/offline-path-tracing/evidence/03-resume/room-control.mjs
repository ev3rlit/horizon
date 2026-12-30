// Independent repository diffuse renderer. Never imported by a product or by the sealed oracle.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { room } from '../../../../../../examples/rendering/demos/room.ts'
import { shapes } from '../../../../../../examples/rendering/demos/kit.ts'
import { rotate } from '@everlight/rendering/host'
import { defineScene } from '../../../../../../packages/reference/src/scene.ts'
import { add, cross, mul, dot, sub } from '../../../../../../packages/reference/src/math.ts'
import { bvh } from '../../../../../../packages/reference/src/bvh.ts'
import { pinhole } from '../../../../../../packages/reference/src/camera.ts'
import { sampleKey, uniform } from '../../../../../../packages/reference/src/sampler.ts'
import { trace, counters } from '../../../../../../packages/reference/src/integrator.ts'

const read = (name) =>
  JSON.parse(readFileSync(new URL('../../fixtures/02/' + name + '.json', import.meta.url)))
const {
  camera,
  options: { width, height },
  light,
  mask,
  maskDigest,
  index,
} = read('d06')
const { seeds, statistics, spp } = read('criteria')
assert.equal(createHash('sha256').update(JSON.stringify(mask)).digest('hex'), maskDigest)
const ray = pinhole(camera, width, height)
function build(action) {
  const world = room.create()({ time: 0, dt: 0, keys: new Set(), action })
  assert.deepEqual(world.eye, camera.eye)
  assert.deepEqual(world.target, camera.target)
  assert.equal(world.instances[index].id, 'porcelain')
  const byName = new Map([...shapes(), ...(world.meshes ?? [])].map((m) => [m.id, m]))
  const vertices = [],
    materials = [],
    triangles = []
  for (const inst of world.instances) {
    const mesh = byName.get(inst.mesh),
      p = mesh.positions
    const scale = inst.scale ?? 1,
      start = vertices.length
    const material =
      materials.push(world.surfaces.find((s) => s.id === inst.surface).baseColor.slice(0, 3)) - 1
    for (let i = 0; i < p.length; i += 3) {
      const v = mul(
        [p[i], p[i + 1], p[i + 2]],
        typeof scale === 'number' ? [scale, scale, scale] : scale,
      )
      vertices.push(add(inst.position, rotate(inst.rotation ?? [0, 0, 0, 1], v)))
    }
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const indices = Array.from(mesh.indices.subarray(i, i + 3), (j) => j + start)
      const [a, b, c] = indices.map((id) => vertices[id])
      const n = cross(sub(b, a), sub(c, a))
      if (dot(n, n) > 1e-24) triangles.push({ material, indices })
    }
  }
  return defineScene({ camera, vertices, triangles, materials, lights: [light], environment: [0, 0, 0] })
}
const variants = []
for (const [variant, action] of [
  ['red', undefined],
  ['white', '벽 색 교체'],
  ['closed', '채광창 여닫기'],
]) {
  const scene = build(action),
    tree = bvh(scene.faces),
    stats = counters()
  const rows = []
  let peak = 0
  for (const seed of seeds) {
    const sum = { emission: [0, 0, 0], direct: [0, 0, 0], indirect: [0, 0, 0] }
    const levels = []
    let first = 0
    for (const count of spp) {
      for (const p of mask)
        for (let s = first; s < count; s++) {
          const key = sampleKey(seed, p, s)
          const path = trace(
            scene,
            tree,
            ray(p % width, Math.floor(p / width), uniform(key, 0), uniform(key, 1)),
            key,
            'path',
            stats,
          )
          for (const layer of Object.keys(sum))
            for (let c = 0; c < 3; c++) {
              const v = path[layer][c]
              assert(Number.isFinite(v) && v >= 0)
              peak = Math.max(peak, v)
              sum[layer][c] += v
            }
        }
      levels.push({
        spp: count,
        ...Object.fromEntries(
          Object.entries(sum).map(([k, v]) => [k, v.map((x) => x / (count * mask.length))]),
        ),
      })
      first = count
    }
    rows.push({ seed, levels })
  }
  assert.equal(stats.camera, mask.length * seeds.length * spp.at(-1))
  variants.push({ variant, rows, stats, peak })
}
function pair(get) {
  const differences = variants[0].rows.map((r, i) =>
    get(r.levels.at(-1), variants[1].rows[i].levels.at(-1)),
  )
  const mean = differences.reduce((a, b) => a + b, 0) / seeds.length
  const margin =
    statistics.t7 *
    Math.sqrt(differences.reduce((s, x) => s + (x - mean) ** 2, 0) / ((seeds.length - 1) * seeds.length))
  return { differences, mean, lower: mean - margin, upper: mean + margin }
}
const rg = (r) => {
  assert(r.indirect[1] > 0)
  return r.indirect[0] / r.indirect[1]
}
const indirect = pair((r, w) => rg(r) - rg(w))
const direct = [0, 1, 2].map((c) =>
  pair((r, w) => (r.direct[c] - w.direct[c]) / Math.max(w.direct[c], statistics.blackFloor)),
)
const pass =
  indirect.lower > 0 &&
  direct.every((p) => Math.max(Math.abs(p.lower), Math.abs(p.upper)) <= statistics.maxD06DirectDrift) &&
  variants[2].peak <= statistics.linearAbsolute
writeFileSync(
  process.argv[2],
  JSON.stringify({ maskDigest, variants, direct, indirect, pass }, null, 2) + '\n',
)
console.log({ pass, indirect: [indirect.lower, indirect.upper], closed: variants[2].peak })
assert(pass)
