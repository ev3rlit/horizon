import test from 'node:test'
import assert from 'node:assert/strict'
import { generateTerrain } from '@everlight/procedural-world/terrain'
import type { Recipe } from '@everlight/procedural-world/authoring'
import recipe from './red-mesa.world.json' with { type: 'json' }
import { pavement } from './paving'

// Use final uploaded floats with the instance origin restored, never the curve
// evaluator, to check the heights actually available to a tyre.
test('rendered tarmac has oriented faces and a continuous ride across strip boundaries', () => {
  const land = generateTerrain(recipe as unknown as Recipe, undefined, true)
  const { meshes, instances } = pavement(land)
  const endpoints = new Map<string, number[][]>()
  let count = 0,
    error = 0,
    seams = 0
  for (const [k, m] of meshes.entries()) {
    if (instances[k].surface !== 'highway') continue
    const p = (j: number) => instances[k].position.map((o, t) => o + m.positions[j * 3 + t])
    for (let j = 0; j < m.indices.length; j += 3) {
      const [a, b, c] = Array.from(m.indices.subarray(j, j + 3), p)
      const area = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
      assert.ok(area > 0, m.id + ' ' + j)
      const [x, y, z] = a.map((v, d) => (v + b[d] + c[d]) / 3)
      const q = land.ground(x, z)
      assert.equal(q.surface, 'asphalt')
      count++
      error = Math.max(error, Math.abs(q.height - y))
    }
    const n = m.positions.length / 6
    for (const j of [0, 1, n, n + 1]) {
      const pair = p(j),
        prev = endpoints.get(String(j > 1 ? j - n + 2 : j))?.[0]
      if (prev) {
        assert.ok(Math.hypot(...pair.map((v, i) => v - prev[i])) < 0.001)
        seams++
      }
      endpoints.set(String(j > 1 ? j - n + 2 : j), [p(j + n - 2)])
    }
  }
  assert.ok(count > 8000 && seams > 40)
  assert.ok(error <= 0.005, 'peak contact error ' + error)
  console.log({ count, seams, error })
})
