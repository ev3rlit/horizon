// P2-01 CPU counterexample. No winner or minimum-spacing policy is assumed for the product.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { jitteredGrid, openModelSource, selectModelFaces } from 'everlight-engine/modeling'
import { collection, compile, execute, fields, inputs, lookup, math } from 'everlight-engine/operation'
import type { Result } from 'everlight-engine/result'
import { corridorSource } from './p2-input.mts'

function value<T>(r: Result<T>): T {
  assert.ok(r.ok, r.ok ? undefined : r.error.code)
  return r.value
}

const keys = z.array(z.string())
const schema = {
  area: z.object({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }),
  up: keys,
  allow: keys,
  blocked: keys,
}
const { area, up, allow, blocked } = inputs(schema)
const eligible = collection.difference(collection.intersection(up, allow), blocked)
const face = (module: string, key: readonly unknown[]) => JSON.stringify([module, key])
const top = (module: string) => face(module, ['plate', 'face', '+Y'])

function distribution(seed: number) {
  const sites = collection.map(jitteredGrid(area, { spacing: 10, seed }), (site) =>
    fields({ site, variant: math.keyedRandom(lookup(site, 'i'), lookup(site, 'j'), seed + 100) }),
  )
  const plan = value(compile(fields({ sites, eligible }), { inputs: schema }))
  return (first: number, end: number) => {
    const raw = corridorSource(first, end)
    raw.seed = seed
    const { parts } = value(openModelSource(raw))
    assert.deepEqual(
      parts.map((p) => p.id),
      raw.outputs,
    )
    const up = parts.map((p, index) => {
      assert.equal(p.solid, parts[0].solid)
      assert.deepEqual(p.matrix.slice(9), [10 * (first + index) + 5, 0, 3])
      const selected = value(
        selectModelFaces(p, { axis: [0, 1, 0], space: 'world', minDot: 0.999999, expect: 'one' }),
      )
      assert.equal(selected.area, 60)
      return face(p.id, selected.faces[0].key)
    })
    // A side is allowed but not upward. m1 is outside the allowed set. m6 is explicitly blocked.
    const allow = parts
      .filter((p) => p.id !== 'm1')
      .flatMap((p) => [top(p.id), face(p.id, ['plate', 'face', '+X'])])
    const blocked = raw.outputs.filter((id) => id === 'm6').map(top)
    for (const set of [up, allow, blocked]) assert.equal(new Set(set).size, set.length)
    const area = { minX: first * 10, maxX: end * 10, minZ: 0, maxZ: 10 }
    const result = value(execute(plan, { inputs: { area, up, allow, blocked } }))
    assert.equal(result.sites.length, end - first)
    assert.deepEqual(result.eligible, raw.outputs.filter((id) => id !== 'm1' && id !== 'm6').map(top))
    return result.sites.flatMap(({ site: { id, i, x, z }, variant }) => {
      const selected = top('m' + i)
      if (!result.eligible.includes(selected)) return []
      // Map each 10 m square to the 10 × 6 m plate. Pin two samples across the cut at X = 40 m.
      const point = i === 3 ? [39.875, 3] : i === 4 ? [40.125, 3] : [x, z * 0.6]
      return [{ id, selected, point, variant }]
    })
  }
}

type Candidates = ReturnType<ReturnType<typeof distribution>>
function conflicts(rows: Candidates) {
  return rows.flatMap(({ id, point: [x, z] }, i) =>
    rows.slice(i + 1).flatMap((b) => {
      const distance = Math.hypot(x - b.point[0], z - b.point[1])
      return distance < 0.5 ? [[id, b.id, distance]] : []
    }),
  )
}

test('P2-A: independent region checks miss a pair even when the candidates agree', (t) => {
  const runs = [42, 43].map((seed) => {
    const region = distribution(seed)
    const whole = region(0, 8)
    const right = region(4, 8)
    const left = region(0, 4)
    const merged = [...right, ...left].sort((a, b) => a.id.localeCompare(b.id))
    assert.deepEqual([...left, ...right], whole)
    assert.deepEqual(
      whole.map((r) => r.id),
      ['0:0', '2:0', '3:0', '4:0', '5:0', '7:0'],
    )
    assert.deepEqual(merged, whole)
    assert.deepEqual([...conflicts(right), ...conflicts(left)], [])
    assert.deepEqual(conflicts(whole), [['3:0', '4:0', 0.25]])
    assert.deepEqual(conflicts(merged), conflicts(whole))
    for (const drop of ['3:0', '4:0'])
      assert.deepEqual(conflicts(whole.filter((r) => r.id !== drop)), [])
    t.diagnostic(JSON.stringify({ seed, first: whole[0], conflicts: conflicts(whole) }))
    return whole
  })
  const [a, b] = runs
  for (const [i, row] of a.entries()) {
    assert.equal(row.id, b[i].id)
    assert.equal(row.selected, b[i].selected)
    assert.notEqual(row.variant, b[i].variant)
    if (row.id === '3:0' || row.id === '4:0') assert.deepEqual(row.point, b[i].point)
    else assert.notDeepEqual(row.point, b[i].point)
  }
})
