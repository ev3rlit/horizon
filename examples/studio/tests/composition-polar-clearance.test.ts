import test from 'node:test'
import assert from 'node:assert/strict'
import { polarPassage, visitorRadius, type Placement } from '../polar-relay/clearance'
import { compileController, point } from '../../../packages/engine/src/physics'
import type { Result } from '../../../packages/engine/src/result'

const survey = { x: -6.9, d: 0.5, width: 8.18 }
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const base: Placement = { name: 'Pump', p: [0.5, 1, -6.5], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] }
test('body clearance projects the surveyed axes, excludes the roof and reverses world Z once', () => {
  const scene: Placement[] = [
    { ...base, name: 'Shell' },
    { ...base, name: 'Cornice' },
    { ...base, p: [0.5, 2.34, -8] },
    { ...base, p: [0.5, -0.321, -8] },
    { ...base, p: [-8, 1, -8] },
    { ...base, p: [0.5, 1, -48] },
    base,
    { ...base, name: 'Rod', p: [-3, 1, -5], u: [-0.6, 0, -0.8], v: [0, -2, 0], w: [-0.8, 0, 0.6] },
  ]
  const lane = take(polarPassage(scene, survey))
  assert.deepEqual(
    lane.plan.obstacles.map((b) => b.id),
    ['Rails', 'Pump_6', 'Rod_7'],
  )
  assert.equal(lane.open(-3, 5), false)
  assert.equal(lane.open(-3.95, 5), false)
  assert.equal(lane.open(-3.97, 5), true)
  assert.equal(lane.open(0.5, 8), true)
  assert.equal(lane.open(-2, 46.17), true)
  assert.equal(lane.open(-2, 46.18), false)
  assert.equal(lane.open(-2, 0.75), false)
  const north = lane.move(0.5, 1, 0, 11)
  assert.deepEqual(north, { x: 0.5, d: 6 - visitorRadius })
  assert.equal(lane.open(north.x, north.d), true)
  const saved = compileController(JSON.parse(JSON.stringify(lane.plan.ir)))
  const p = (x: number, z: number) => point(saved.ir.space, x, z)
  assert.deepEqual(take(saved.move(p(0.5, 1), p(0.5, 12))), take(lane.trace(0.5, 1, 0, 11)))
  const bad = lane.trace(0.5, 6.5, 1, 0)
  if (bad.ok) assert.fail()
  assert.equal(bad.error.code, 'controller.overlap')
  assert.equal(bad.error.context.id, 'Pump_6')
  assert.deepEqual(lane.trace(0.5, 1, 0, 11), saved.move(p(0.5, 1), p(0.5, 12)))
})
test('both directions of a short diagonal graze the pump despite two legal endpoints', () => {
  const lane = take(polarPassage([base], survey))
  const offset = (visitorRadius - 0.0002) * Math.SQRT1_2,
    d = 0.021 * Math.SQRT1_2
  for (const direction of [1, -1]) {
    const x = -offset + d * direction,
      z = 6 - offset - d * direction,
      dx = -2 * d * direction,
      dz = -dx
    assert.ok(lane.open(x, z) && lane.open(x + dx, z + dz))
    assert.ok(!lane.open(x + dx / 2, z + dz / 2))
    const path = take(lane.trace(x, z, dx, dz))
    assert.equal(path.state, 'slid')
    assert.equal(path.legs[0].hit?.contacts[0].id, 'Pump_0')
    assert.ok(lane.open(path.position.x, path.position.z))
    assert.deepEqual(lane.move(x, z, dx, dz), { x: path.position.x, d: path.position.z })
  }
})
test('corrupt survey data is diagnosed before filtering or projecting fixtures', () => {
  const result = polarPassage([{ ...base, p: [1, NaN, 1] }], survey)
  if (result.ok) assert.fail()
  assert.equal(result.error.code, 'schema.invalid')
  assert.deepEqual(result.error.path, ['items', 0, 'p', 1])
  let reads = 0
  const bad = polarPassage(
    [
      {
        ...base,
        get name() {
          reads++
          return 'Pump'
        },
      },
    ],
    survey,
  )
  assert.equal(bad.ok, false)
  assert.equal(reads, 0)
})
