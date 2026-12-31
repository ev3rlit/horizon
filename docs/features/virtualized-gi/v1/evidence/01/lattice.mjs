// node --import tsx docs/features/virtualized-gi/v1/evidence/01/lattice.mjs
// Only centre rays are traced. All selected cells are assumed ready, visibility = 1.
// Replay all saved selections. Rebuild only base and rankedBase from today's demand.
// The rotated-box variants are supplied address lists, not engine features.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as lighting from '@everlight/rendering/lighting'
import * as native from '@everlight/rendering/offline/node'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as survey from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as sampling from '../../../../../../examples/rendering/spatial-scan/sampling.ts'
import * as requests from '../../../../../../packages/rendering/src/lighting/cache-demand.ts'
import * as math from '../../../../../../packages/rendering/src/scene/math.ts'

const input = JSON.parse(readFileSync(new URL('../receivers.json', import.meta.url), 'utf8'))
const { spacingM, capacity, normalToleranceM, rankingSamples } = input
assert.deepEqual(
  [spacingM, capacity, normalToleranceM, rankingSamples, input.visibility],
  [[2, 4, 8], 16, 0.02, 4096, 1],
)
assert.deepEqual(
  input.frames.map((f) => f.id),
  ['tower', 'basin'],
)

async function primary(frame, receipt) {
  const engine = native.nativeExecutor({ workers: 1 })
  try {
    const job = engine.prepare(frame, sampling.scanPolicy(256, observations.seeds[0]))
    try {
      assert.equal(job.key, receipt)
      return await job.center()
    } finally {
      job.release()
    }
  } finally {
    engine.close()
  }
}

function surface(camera, size, { depth, normal, instance }, hits) {
  const [w, h] = size
  assert.deepEqual([depth.length, normal.length, instance.length], [w * h, w * h * 3, w * h])
  assert.notEqual(camera.projection, 'orthographic')
  const pitch = (2 * Math.tan(camera.fov / 2)) / h
  const f = math.rotate(camera.rotation, [0, 0, -1])
  const r = math.rotate(camera.rotation, [pitch, 0, 0])
  const d = math.rotate(camera.rotation, [0, -pitch, 0])
  const points = new Float64Array(6 * hits)
  const pixel = new Uint32Array(hits)
  let n = 0
  for (let i = 0; i < w * h; i++) {
    if (instance[i] < 0) continue
    const u = (i % w) + 0.5 - w / 2,
      v = Math.floor(i / w) + 0.5 - h / 2
    const dx = f[0] + r[0] * u + d[0] * v,
      dy = f[1] + r[1] * u + d[1] * v,
      dz = f[2] + r[2] * u + d[2] * v
    const m = depth[i] / Math.sqrt(dx * dx + dy * dy + dz * dz)
    const j = 6 * n
    points[j] = camera.position[0] + m * dx
    points[j + 1] = camera.position[1] + m * dy
    points[j + 2] = camera.position[2] + m * dz
    points.set(normal.subarray(3 * i, 3 * i + 3), j + 3)
    pixel[n++] = i
  }
  assert.equal(n, hits)
  return { points, pixel }
}

function decode(keys) {
  assert.equal(new Set(keys).size, keys.length)
  return keys.map((key) => {
    const [level, x, y, z] = key.split(':').map(Number)
    const s = spacingM[level]
    assert(s && [x, y, z].every(Number.isSafeInteger))
    return { key, level, s, x: (x + 0.5) * s, y: (y + 0.5) * s, z: (z + 0.5) * s }
  })
}

// Negative = outside support, zero = rejected by the 2 cm normal-side test.
function weight(c, p, j) {
  const dx = p[j] - c.x,
    dy = p[j + 1] - c.y,
    dz = p[j + 2] - c.z
  if (Math.abs(dx) >= c.s || Math.abs(dy) >= c.s || Math.abs(dz) >= c.s) return -1
  if (dx * p[j + 3] + dy * p[j + 4] + dz * p[j + 5] > normalToleranceM) return 0
  return (1 - Math.abs(dx) / c.s) * (1 - Math.abs(dy) / c.s) * (1 - Math.abs(dz) / c.s)
}

function rank(keys, points) {
  return decode(keys)
    .map((c) => {
      let score = 0
      for (let i = 0; i < rankingSamples; i++) {
        const j = 6 * Math.floor(((i + 0.5) * (points.length / 6)) / rankingSamples)
        score += Math.max(0, weight(c, points, j))
      }
      return { key: c.key, score }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, capacity)
    .map((c) => c.key)
}

// Same ordered address list, more ready cells. No change to the hit, mask or lighting.
function transition(keys, points, pixel, width, count, before, after) {
  let lost = 0,
    gained = 0,
    decreased = 0,
    example = null
  for (let i = 0; i < pixel.length; i++) {
    if (after[i] + 1e-6 < before[i]) decreased++
    if (before[i] < 0.8 && after[i] >= 0.8) gained++
    if (before[i] < 0.8 || after[i] >= 0.8) continue
    lost++
    if (example) continue
    const support = (limit) => {
      const sums = spacingM.map(() => 0)
      for (const c of decode(keys.slice(0, limit))) {
        sums[c.level] += Math.max(0, weight(c, points, 6 * i))
      }
      return sums.map((v) => +v.toFixed(6))
    }
    example = {
      xy: [pixel[i] % width, Math.floor(pixel[i] / width)],
      before: +before[i].toFixed(6),
      after: +after[i].toFixed(6),
      beforeByLevel: support(count),
      afterByLevel: support(2 * count),
    }
  }
  return { decreased, lost, gained, example }
}

// Count support losses independently of radiance and of actual depth moments.
function evaluate(keys, points, out) {
  const cells = decode(keys)
  const used = new Uint8Array(cells.length)
  const sums = new Float64Array(spacingM.length)
  let positive = 0,
    atLeast08 = 0,
    outside = 0,
    normalRejected = 0,
    finestSuppressed = 0,
    peak = 0
  for (let j = 0; j < points.length; j += 6) {
    let nearby = false
    sums.fill(0)
    for (let k = 0; k < cells.length; k++) {
      const cell = cells[k],
        w = weight(cell, points, j)
      if (w < 0) continue
      nearby = true
      if (w > 0) {
        used[k] = 1
        sums[cell.level] += w
      }
    }
    const value = sums[0] || sums[1] || sums[2]
    if (out) out[j / 6] = value
    if (!nearby) outside++
    else if (!value) normalRejected++
    else positive++
    if (value >= 0.8) atLeast08++
    else if (Math.max(sums[0], sums[1], sums[2]) >= 0.8) finestSuppressed++
    peak = Math.max(peak, value)
  }
  assert.equal(outside + normalRejected + positive, points.length / 6)
  return {
    positive,
    atLeast08,
    unused: used.filter((v) => !v).length,
    outside,
    normalRejected,
    finestSuppressed,
    peak: +peak.toFixed(6),
  }
}

async function verify({ id, frame, hits, receipt, variants, firstCells, candidates }) {
  const fixed = observations.playback(observations.view(id))('cold')
  assert.deepEqual(fixed, frame)
  const [w, h] = frame.size
  const projection = lighting.projector()
  let camera, keys
  try {
    const { scene } = projection.project(
      fixed,
      survey.surveyLighting().hybrid,
      scan.rasterBindings(fixed),
    )
    camera = scene.camera
    keys = requests.demand(camera, scene.world, spacingM[0], spacingM.length, 10000, w / h)
    assert.equal(keys.length, candidates.base)
    assert.deepEqual(keys.slice(0, capacity), variants.base.keys)
  } finally {
    projection.dispose()
  }
  const { points, pixel } = surface(camera, frame.size, await primary(fixed, receipt), hits)
  assert.deepEqual(rank(keys, points), variants.rankedBase.keys)
  const prefix = evaluate(keys.slice(0, firstCells.count), points)
  assert.equal(prefix.positive, firstCells.positive)
  assert.equal(prefix.atLeast08, firstCells.atLeast08)
  const eight = new Float64Array(hits),
    before = new Float64Array(hits),
    after = new Float64Array(hits)
  const prefix8 = evaluate(keys.slice(0, 8), points, eight)
  const selections = {}
  for (const name of ['base', 'obb', 'rankedBase', 'rankedObb']) {
    const saved = variants[name]
    assert.equal(saved.keys.length, capacity)
    const row = evaluate(saved.keys, points, name === 'base' ? before : null)
    for (const field of ['positive', 'atLeast08', 'unused'])
      assert.equal(row[field], saved[field], id + ' ' + name + ' ' + field)
    selections[name] = row
  }
  // Counterfactual only. The actual host stores 16 cells, not 32.
  const prefix32 = evaluate(keys.slice(0, 32), points, after)
  const from8to16 = transition(keys, points, pixel, w, 8, eight, before)
  const from16to32 = transition(keys, points, pixel, w, 16, before, after)
  assert.equal(prefix8.atLeast08 - from8to16.lost + from8to16.gained, selections.base.atLeast08)
  assert.equal(selections.base.atLeast08 - from16to32.lost + from16to32.gained, prefix32.atLeast08)
  return {
    id,
    frame,
    receipt,
    hits,
    firstCells: { count: firstCells.count, ...prefix },
    prefix8,
    selections,
    prefix32,
    from8to16,
    from16to32,
  }
}

const frames = []
for (const f of input.frames) {
  frames.push(await verify(f))
  console.error(f.id + ' checked')
}
console.log(
  JSON.stringify(
    { method: 'CPU center rays, visibility 1, all selected cells ready', spacingM, frames },
    null,
    2,
  ),
)
