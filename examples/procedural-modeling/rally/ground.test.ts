import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateField } from '../../../packages/rendering/src/features'
import { groundInputs, groundVisibility } from './ground'
import { wheelCentre } from './dimensions'

const [x, , z] = wheelCentre.map((mm) => mm / 1000)
const sample = (travel: number, steer: number) => {
  const read = evaluateField(groundVisibility, { inputs: groundInputs({ travel, steer }) })
  return (a: number, b: number) => Number(read(a, 0, b))
}
test('Diffuse ground visibility is bounded and follows the contact and the undertrays', () => {
  const read = sample(0, 0)
  assert.ok(read(0, 0) < 0.06)
  assert.ok(read(3, 4) > 0.999)
  for (const a of [x, -x])
    for (const b of [z, -z]) {
      assert.ok(read(a, b) < 0.02)
      assert.ok(read(a, b) < sample(30, 0)(a, b))
    }
  for (let i = -2; i < 2; i += 0.08)
    for (let j = -3; j < 3; j += 0.09) {
      const v = read(i, j)
      assert.ok(v >= 0 && v <= 1 && Math.abs(v - read(-i, -j)) < 1e-5)
    }
})
test('Steering rotates only the front tyre contribution', () => {
  const aligned = sample(0, 0)
  const turn = sample(0, 0.48)
  assert.equal(turn(x + 0.051, -z + 0.059), aligned(x + 0.051, -z + 0.059))
  assert.ok(Math.abs(turn(x + 0.051, z + 0.059) - aligned(x + 0.051, z + 0.059)) > 0.03)
})

test('A gallery control casts occlusion at its own axles, not at the wider Rally hubs', () => {
  const read = evaluateField(groundVisibility, {
    inputs: groundInputs({ steer: 0.48, travel: 30 }, true),
  })
  assert.ok(Number(read(0.74, 0, 1.03)) < 0.02)
  assert.ok(Number(read(x, 0, z)) > 0.2)
})
