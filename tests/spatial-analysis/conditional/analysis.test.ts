import assert from 'node:assert/strict'
import test from 'node:test'
import * as a from 'everlight-engine/observation/analysis'

const surface = (
  role: string,
  values: number[],
  options: Partial<a.GridInput> = {},
  access: a.Access = {},
) =>
  a.grid(
    { width: 5, height: 4, values, role, quantity: 'height', unit: 'm', step: [2, 1], ...options },
    access,
  )
const v = Array.from({ length: 20 }, (_, i) => (i % 5) ** 2)
const h = a.input('h', { quantity: 'height', unit: 'm' })
const y = a.input('y', { quantity: 'height', unit: 'm' })
const query = a.request(
  a.profile({
    avg: a.moments(y),
    linked: a.correlation(a.pair(h, y)),
    part: a.moments(a.select(y, { input: 'box' })),
  }),
)
function plan() {
  const p = a.compile(JSON.parse(JSON.stringify(query)))
  if (!p.ok) assert.fail(JSON.stringify(p.error))
  return p.value
}
const box: a.Region = [
  [1, 1],
  [3, 3],
]
const where: a.Condition[] = [
  { input: 'h', field: 'gradient', min: 2, unit: 'm/m' },
  { input: 'h', field: 'laplacian', unit: 'm/m²', max: 0.51, min: 0.5 },
]

test('physical stencils precede masks, joined moments and ROI selection across domains', async () => {
  // h=i², dx=2, central gradient=i, Laplacian=1/2. Valid centers have x=1,2,3 and y=1,2.
  for (const role of ['terrain', 'film']) {
    const bindings = {
      h: surface(role, v),
      y: surface(
        'response',
        v.map((x) => 11 - x),
      ),
      box,
    }
    const result = await a.conditionalDescriptor(plan(), bindings, where)
    assert.equal(result.state, 'ok')
    if (result.state !== 'ok') return
    assert.equal(result.selected, 4)
    assert.equal(result.eligible, 6)
    const stored = a.descriptorSchema.parse(JSON.parse(JSON.stringify(result.descriptor)))
    const { avg, linked, part } = stored.features
    assert.equal(avg.value, 4.5)
    assert.ok(Math.abs(linked.value! + 1) < 1e-10)
    assert.equal(part.n, 2)
    assert.equal(part.value, 7)
    assert.equal(a.compare(stored, result.descriptor).rows[0].distance, 0)
    const other = await a.conditionalDescriptor(plan(), bindings, [{ ...where[0], min: 1 }])
    assert.equal(other.state, 'ok')
    if (other.state === 'ok') assert.throws(() => a.compare(stored, other.descriptor))
  }
})

test('exclusive upper bound keeps tied values together and shared weights survive selection', async () => {
  const weights = v.map((x) => (x === 4 ? 2 : 1))
  const result = await a.conditionalDescriptor(
    plan(),
    { h: surface('h', v, { weights }), y: surface('z', v, { weights }), box },
    [{ input: 'h', unit: 'm', field: 'value', min: 1, max: 9 }],
  )
  assert.equal(result.state, 'ok')
  if (result.state === 'ok') {
    assert.equal(result.selected, 8)
    assert.equal(result.descriptor.features.avg.value, 3)
    assert.equal(result.descriptor.features.avg.mass, 12)
  }
})

test('incomplete, unsynchronized or empty populations do not count as matches', async () => {
  let released = 0
  const guide = surface('height', v, {}, { onRelease: () => released++ })
  const run = (extra: Partial<a.GridInput>, conditions = where) =>
    a.conditionalDescriptor(plan(), { h: guide, y: surface('density', v, extra), box }, conditions)
  for (const [changes, reason] of [
    [{ validity: [2, ...v.slice(1).map(() => 1)] }, 'incompleteCoverage'],
    [{ origin: [0, 1] }, 'alignment'],
    [{ commit: 'other' }, 'alignment'],
    [{ evidence: 'estimated' }, 'estimated'],
    [{ weights: v.map(() => 2) }, 'weights'],
  ] as const)
    assert.deepEqual(await run(changes), { state: 'need', reason })
  assert.equal(released, 5)
  assert.deepEqual(await run({}, [{ ...where[0], min: 10 }]), { state: 'need', reason: 'empty' })
  assert.deepEqual(await run({}, [{ ...where[0], unit: 'm' }]), { state: 'need', reason: 'unit' })
  await assert.rejects(run({}, [{ ...where[0], max: 2 }]))
})

test('a revoked lease cannot publish a derived observation', async () => {
  let revision = 0,
    released = 0
  const guide = surface('height', v, {}, { latest: () => revision, onRelease: () => released++ })
  const other = surface('y', v, {}, { onRead: () => revision++ })
  await assert.rejects(a.conditionalDescriptor(plan(), { h: guide, y: other, box }, where))
  assert.equal(released, 1)
})

test('signed edge transfer distinguishes contrast inversion, ignores row wraps and reports ties', () => {
  const grid = { width: 3, height: 2, values: [0, 1, 1, 99, 100, 100] }
  const opposite = { ...grid, values: [1, 0, 0, 1, 0, 0] }
  const edge = a.math.edgeResponse(grid, opposite, 0, 0.25)
  assert.deepEqual(edge, { state: 'ok', nonzero: 1, count: 1, cut: 1, tied: true, value: -1 })
  assert.equal(a.math.edgeResponse(grid, grid, 0, 0.5).value, 1)
  assert.equal(a.math.edgeResponse(opposite, grid, 1, 1).reason, 'flatGuide')
  assert.equal(a.math.edgeResponse(grid, { ...opposite, mask: [1, 0, 1, 1, 1, 1] }, 0).state, 'need')
  assert.throws(() => a.math.edgeResponse(grid, { ...opposite, spacing: [0.5, 0.5] }, 1))
})
