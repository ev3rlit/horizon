import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { clearance, walking } from './trunks'
import { directory } from './horizon'
import { extent, type Land } from './land'
import { fromSurvey } from './watershed'

const wood = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)
function walker(type = 1.2, height = 13, x = 0, z = 0) {
  const trees = new Float32Array([x, z, height, type])
  const ground: Land = {
    height: (x, z) => 0.018 * x - 0.013 * z,
    shadeAtEye: () => 0,
    data: new Uint16Array(),
    trees,
  }
  return walking(ground, wood, directory(trees))
}
const pose = (x: number, z: number, height = 1.63) => ({ x, z, height })
test('a single boosted 100 ms step cannot cross even a young trunk', () => {
  for (let species = 0; species < 8; species++) {
    const walk = walker(species + 0.754, 3)
    const end = walk(pose(0, -2.1), pose(0, 2.1))
    assert.ok(end.z < 0)
    assert.ok(Math.hypot(end.x, end.z) >= clearance - 0.01)
    assert.equal(end.height, 1.63)
    const above = pose(0, 2.1, 7)
    assert.equal(walk(pose(0, -2.1, 7), above), above)
  }
})
test('the same real bark rings stop walking and fast descent, allowing travel beside and above the trunk', () => {
  const walk = walker()
  const contact = walk(pose(0, -1.2), pose(0, 0))
  assert.ok(contact.z < -0.2)
  // A direct strike spends more of the step on the inward normal
  // than a grazing one. Neither should erase the sideways component.
  const direct = walk(pose(-1, -0.18), pose(1, -0.18))
  assert.ok(direct.x > contact.z && direct.z < -0.4)
  const past = walk(pose(-1, -0.36), pose(1, -0.36))
  assert.ok(past.x > 0.5 && past.z < -0.42)
  const descent = walk(pose(0, 0, 500), pose(0, 0, 0.3))
  assert.ok(Math.hypot(descent.x, descent.z) > 0.2)
  const eye = pose(-1, 0, 2.2)
  assert.equal(walk(eye, eye), eye)
  const side = pose(-1, 3)
  assert.equal(walk(eye, side), side)
})
test('sweeps and trunk placement agree on the other side of a warped survey boundary', () => {
  const walk = walker(2.853, 12, -1023, 1023)
  const { x, z } = fromSurvey(-1023 + extent * 3, 1023 - extent * 5)
  const stop = walk(pose(x, z - 2), pose(x, z))
  assert.ok(stop.z < z - 0.2)
  const clear = pose(-1023 + extent * 3, 1023 - extent * 5)
  assert.equal(walk({ ...clear, z: clear.z - 2 }, clear), clear)
})
