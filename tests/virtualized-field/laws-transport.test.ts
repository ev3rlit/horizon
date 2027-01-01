import test from 'node:test'
import assert from 'node:assert/strict'
import * as field from 'everlight-engine/field'
import cases from '../../docs/features/virtualized-field/acceptance.cases.json' with { type: 'json' }

function take<T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const near = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)), [a, b].join(' vs '))
const total = (m: readonly number[]) => m.reduce((a, b) => a + b, 0)

test('A2.1 signed face upwind converges to the exact half-domain integral while passive advection loses mass', () => {
  const c = cases.transport
  const source = field.field.scalar({
    space: 'Box',
    origin: [0, 0, 0],
    step: [1, 1, 1],
    size: [3, 2, 2],
    unit: 'kg/m^3',
    values: Array(4).fill([0, 1, 0]).flat(),
  })
  const wind = field.field.scalar({ ...source, unit: 'm/s', values: source.values.map((x) => x / 2) })
  const zero = field.field.constant(wind, 0)
  const passive = field.field.advect(field.field.vector(wind, zero, zero), source, 1, 'reject')
  near(field.field.integrate(passive.field).value, c.expectedPassiveKg)
  const tent = (x: number) => 1 - Math.abs(1 - x)
  let last = Infinity
  for (const n of c.cellsPerM) {
    const dx = 1 / n
    let massesKg: readonly number[] = Array.from(
      { length: c.lengthM * n },
      (_, i) => dx * tent(dx * (i + 0.5)),
    )
    const volumesM3 = massesKg.map(() => dx)
    const faces = massesKg.slice(1).map((_, i) => ({
      id: 'face' + i,
      from: i,
      to: i + 1,
      areaM2: 1,
      velocityMps: tent((i + 1) * dx) / 2,
    }))
    for (let i = 0; i < n; i++) {
      const state = take(field.upwind({ massesKg, volumesM3, seconds: c.durationS / n, faces }))
      massesKg = state.massesKg
      assert.ok(massesKg.every((m) => m >= 0))
      near(total(massesKg), c.expectedConservedKg)
    }
    const left = total(massesKg.slice(0, n))
    const error = Math.abs(left - 0.5 / Math.E)
    assert.ok(error < last)
    last = error
    if (n === 32) near(left, c.expectedLeftAt32Kg)
  }
  assert.ok(last < 0.00088)
})

test('A2.7 boundary ledger, passive channels, closed cell, negative flow, duplicate face and substep limit', () => {
  const cell = { seconds: 1, massesKg: [150], volumesM3: [32], carried: [[30], [-75]] }
  const out = {
    id: 'seam',
    from: 0,
    to: 'outside',
    boundary: 'open',
    areaM2: 1,
    velocityMps: 1,
    outsideKgM3: 0,
  } as const
  const step = take(field.upwind({ ...cell, faces: [out] }))
  near(step.outflowKg, 4.6875)
  near(step.massesKg[0], 145.3125)
  assert.deepEqual(step.carriedOut, [0.9375, -2.34375])
  const back = take(
    field.upwind({
      ...cell,
      faces: [{ ...out, velocityMps: -1, outsideKgM3: 3, outsidePerKg: [0.5, 2] }],
    }),
  )
  assert.equal(back.inflowKg, 3)
  assert.deepEqual(back.carried, [[31.5], [-69]])
  assert.deepEqual(
    take(field.upwind({ ...cell, faces: [{ ...out, boundary: 'closed' }] })).massesKg,
    [150],
  )
  const split = take(field.upwind({ ...cell, faces: [{ ...out, velocityMps: 512 }] }))
  assert.equal(split.substeps, 16)
  assert.equal(split.outflowKg, 150)
  for (const [faces, why] of [
    [[out, out], 'field.overlap'],
    [[{ ...out, velocityMps: 513 }], 'field.cfl'],
    [[{ ...out, velocityMps: -1 }], 'field.support'],
  ] as const) {
    const r = field.upwind({ ...cell, faces })
    assert.ok(!r.ok && r.error.code === why)
  }
  assert.deepEqual(cell.massesKg, [150])
})

test('A2.7 periodic X agrees with individually oriented finite volume faces and does not borrow adjoining rows', () => {
  const start = [1, 2, 3, 4, 5, 6]
  const masses = Float64Array.from(start)
  for (const courant of [-1, -0.2, 0, 0.5, 1]) {
    const expected = take(
      field.upwind({
        volumesM3: start.map(() => 1),
        massesKg: start,
        seconds: 1,
        faces: start.map((_, i) => ({
          id: 'face' + i,
          from: i,
          to: i % 3 === 2 ? i - 2 : i + 1,
          boundary: 'periodic',
          areaM2: 1,
          velocityMps: courant,
        })),
      }),
    )
    const out = take(field.periodicX(masses, 3, courant))
    assert.deepEqual([...out], expected.massesKg)
  }
  assert.equal(field.periodicX(masses, 3, 0.5, masses).ok, false)
  assert.deepEqual([...masses], start)
  for (let i = 0; i < 10000; i++) {
    const next = take(field.periodicX(masses, 3, i % 2 === 0 ? 0.25 : -0.25))
    masses.set(next)
    near(total([...masses]), total(start))
  }
})
