import { math } from 'everlight-engine/observation/analysis'
import test from 'node:test'
import { results } from '../coverage.js'
import assert from 'node:assert/strict'

// Independent flood fill of a padded binary image, without any persistence machinery.
function counts(g: math.Grid, t: number) {
  const w = g.width + 2,
    h = g.height + 2
  const cells = new Uint8Array(w * h)
  for (let i = 0; i < g.values.length; i++)
    cells[1 + (i % g.width) + w * (1 + Math.floor(i / g.width))] = Number(g.values[i] >= t)
  const seen = new Uint8Array(w * h)
  const n = [-1, 0] // The entire outside collar is one background region.
  for (let i = 0; i < cells.length; i++) {
    if (seen[i]) continue
    const c = cells[i],
      queue = [i]
    seen[i] = 1
    n[c]++
    for (let k = 0; k < queue.length; k++) {
      const q = queue[k],
        x = q % w,
        y = Math.floor(q / w)
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          if (c && Math.abs(u - x) + Math.abs(v - y) > 1) continue
          const j = v * w + u
          if (!seen[j] && cells[j] === c) {
            seen[j] = 1
            queue.push(j)
          }
        }
    }
  }
  return { level: t, components: n[1], holes: n[0], euler: n[1] - n[0] }
}
function compare(g: math.Grid) {
  const data = math.topology(g)
  assert.equal(data.state, 'ok')
  const expected = [...new Set(Array.from(g.values))].sort((a, b) => b - a).map((t) => counts(g, t))
  assert.deepEqual(data.curve, expected)
  for (const span of [...data.components, ...data.holes])
    assert.ok(span.death === null || span.birth > span.death)
  return data
}
test('A26 / ring / simultaneous ties, open foreground and reversed background lifetime', (t) => {
  const g = { width: 3, height: 3, values: [1, 1, 1, 1, 0, 1, 1, 1, 1] }
  const ring = compare(g)
  assert.deepEqual(ring.curve, [
    { level: 1, components: 1, holes: 1, euler: 0 },
    { level: 0, components: 1, holes: 0, euler: 1 },
  ])
  assert.deepEqual(ring.components, [{ birth: 1, death: null, seed: 0 }])
  assert.deepEqual(ring.holes, [{ birth: 1, death: 0, seed: 4 }])
  const disk = compare({ ...g, values: Array(9).fill(1) })
  assert.deepEqual(math.topologicalDistance(ring, disk), { components: 0, holes: 1, total: 1 })
  assert.equal(math.topologicalDistance(disk, disk).total, 0)
  results(t)(
    'Topological|bettiNumbers|eulerCharacteristic|persistentHomology|topologicalDistance',
    'β0, β1, χ at 1 then 0, hole lifetime, ring–disk and disk–disk distances',
    [
      ...ring.curve.flatMap((s) => [s.components, s.holes, s.euler]),
      ring.holes[0].birth - ring.holes[0].death!,
      math.topologicalDistance(ring, disk).total,
      math.topologicalDistance(disk, disk).total,
    ],
    [1, 1, 0, 1, 0, 1, 1, 1, 0],
  )
  const fused = compare({ width: 3, height: 1, values: [2, 1, 2] })
  assert.deepEqual(fused.components, [
    { birth: 2, death: null, seed: 0 },
    { birth: 2, death: 1, seed: 2 },
  ])
  const two = compare({ width: 5, height: 3, values: [5, 5, 5, 5, 5, 5, 0, 2, 1, 5, 5, 5, 5, 5, 5] })
  assert.deepEqual(two.holes, [
    { birth: 5, death: 0, seed: 6 },
    { birth: 2, death: 1, seed: 8 },
  ])
})
test('A26 / every 3×3 binary field and 64 graded fields / independent padded exterior', (t) => {
  let levels = 0
  for (let bits = 0; bits < 512; bits++)
    levels += compare({
      width: 3,
      height: 3,
      values: Array.from({ length: 9 }, (_, i) => (bits >> i) & 1),
    }).curve.length
  // Only the all-zero and all-one fields have one distinct threshold.
  results(t)(
    'Advanced Topological Analysis',
    'independently checked binary thresholds, 3D and general complex',
    [
      levels,
      math.topology({ width: 1, height: 1, values: [0] }, { dimension: 3 }).state,
      math.topology({ width: 1, height: 1, values: [0] }, { complex: 'general' }).state,
    ],
    [510 * 2 + 2, 'unsupported', 'unsupported'],
  )
  let seed = 19
  for (let k = 0; k < 64; k++)
    compare({
      width: 8,
      height: 7,
      values: Int8Array.from({ length: 56 }, () => {
        seed = Math.imul(seed, 1664525) + 1013904223
        return (seed >>> 29) - 4
      }),
    })
})
test('A26 / unsupported topology / holes are never inferred from unobserved background', () => {
  const g = { width: 2, height: 2, values: [1, 0, 0, 1] }
  assert.equal(math.topology(g, { dimension: 3 }).state, 'unsupported')
  assert.equal(math.topology(g, { complex: 'general' }).state, 'unsupported')
  assert.equal(math.topology(g, { repeat: true }).state, 'unsupported')
  assert.equal(math.topology(g, { connectivity: 8 }).state, 'unsupported')
  assert.equal(math.topology({ ...g, mask: [1, 0, 1, 1] }).state, 'need')
})
