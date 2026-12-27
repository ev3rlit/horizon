// Small design witnesses. All collection operations below are in the current SDK.
import assert from 'node:assert/strict'
import test from 'node:test'
import { jitteredGrid } from 'everlight-engine/modeling'
import { value } from '../../../../tests/support/operation.ts'
import {
  collection as c,
  fields,
  compile,
  inputs,
  list,
  lookup,
  compare,
  math,
  logic,
  execute,
} from 'everlight-engine/operation'
import { z } from 'zod'
const schema = {
  sites: z.array(z.object({ i: z.int(), x: z.number(), z: z.number(), priority: z.int() })),
}
const { sites } = inputs(schema)
const order = c.sortBy(sites, c.desc('priority'), c.asc('i'))
const kept = c.reduce(order, c.limit(sites, 0), (winners, site) => {
  const clear = c.every(winners, (other) => {
    const dx = math.subtract(lookup(site, 'x'), lookup(other, 'x'))
    const dz = math.subtract(lookup(site, 'z'), lookup(other, 'z'))
    return compare.atLeast(math.add(math.multiply(dx, dx), math.multiply(dz, dz)), 0.25)
  })
  return logic.choose(
    clear,
    c.flatMap(list(winners, list(site)), (part) => part),
    winners,
  )
})

const plan = value(compile(fields({ kept, low: c.limit(kept, 2) }), { inputs: schema }))
function select(rows: z.infer<typeof schema.sites>) {
  const out = value(execute(plan, { inputs: { sites: rows } }))
  return { kept: out.kept.map((r) => r.i), low: out.low.map((r) => r.i) }
}
test('P2-A: both seeds and both region orders keep the same five sites and two low-budget marks', () => {
  const area = {
    area: z.object({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }),
  }
  const expected = [
    [0, 0.904419278, 2.588104036, 0.327504925, 4.313506726, 4.790728576, 0.760457415],
    [2, 21.157850355, 4.631996547, 0.095364641, 26.318318543, 2.485112448, 0.288473814],
    [3, 39.875, 3, 0.678008922, 39.875, 3, 0.540290999],
    [4, 40.125, 3, 0.237261201, 40.125, 3, 0.886526739],
    [5, 53.191933979, 2.706185344, 0.722393896, 59.773879452, 5.893597827, 0.989220864],
    [7, 70.303286696, 1.262081985, 0.490254245, 70.267107785, 1.751643379, 0.912561862],
  ]
  for (const seed of [42, 43]) {
    const plan = value(
      compile(
        c.map(jitteredGrid(inputs(area).area, { spacing: 10, seed }), (s) =>
          fields({ site: s, variant: math.keyedRandom(lookup(s, 'i'), lookup(s, 'j'), seed + 100) }),
        ),
        { inputs: area },
      ),
    )
    function region(minX: number, maxX: number) {
      return value(execute(plan, { inputs: { area: { minX, maxX, minZ: 0, maxZ: 10 } } }))
        .filter(({ site }) => site.i !== 1 && site.i !== 6)
        .map(({ site: { i, x, z }, variant }) => ({
          i,
          x: i === 3 ? 39.875 : i === 4 ? 40.125 : x,
          z: i === 3 || i === 4 ? 3 : z * 0.6,
          variant,
          priority: 1,
        }))
    }
    const whole = region(0, 80),
      left = region(0, 40),
      right = region(40, 80)
    const offset = seed === 42 ? 1 : 4
    assert.deepEqual(
      whole.map(({ i, x, z, variant }) => [i, ...[x, z, variant].map((n) => +n.toFixed(9))]),
      expected.map((row) => [row[0], ...row.slice(offset, offset + 3)]),
    )
    for (const rows of [whole, left.concat(right), right.concat(left)]) {
      assert.deepEqual(select(rows), { kept: [0, 2, 3, 5, 7], low: [0, 2] })
    }
    assert.deepEqual([...select(left).kept, ...select(right).kept], [0, 2, 3, 4, 5, 7])
    assert.deepEqual(
      select(whole.map((r) => (r.i === 4 ? { ...r, priority: 2 } : r))).kept,
      [4, 0, 2, 5, 7],
    )
  }
})

test('P2-A: a loser cannot suppress the next site, distance equal to 0.5 m is admissible', () => {
  const row = (i: number, x: number) => ({ i, x, z: 0, priority: 1 })
  const [a, b, k] = [row(2, 0), row(3, 0.375), row(10, 0.75)]
  for (const order of [
    [a, b, k],
    [a, k, b],
    [b, a, k],
    [b, k, a],
    [k, a, b],
    [k, b, a],
  ])
    assert.deepEqual(select(order).kept, [2, 10])
  assert.deepEqual(select([k, b]).kept, [3])
  assert.deepEqual(select([row(2, 0), row(10, 0.5)]).kept, [2, 10])
  assert.deepEqual(select([row(2, 0), row(10, 0.5 - 1e-9)]).kept, [2])
})
