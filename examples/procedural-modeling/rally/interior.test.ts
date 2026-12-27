import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { modelWorld } from '../../../packages/rendering/src/host'
import { Car, base, matrix } from './parts'
import { interior } from './interior'

const car = new Car(base)
interior(car)
const cabin = car.artifact()
test('Cabin parts preserve the datum, trim and shared placement identities', () => {
  assert.equal(modelWorld(cabin).instances.length, cabin.instances.length)
  const marks = new Map(cabin.instances.map((i) => [i.id, i]))
  assert.deepEqual(marks.get('ConsoleShifter')?.matrix.slice(9), [0, 0.505, 0.08])
  assert.deepEqual(marks.get('WheelRimLeather')?.matrix.slice(9), [-0.367, 0.865, 0.29])
  assert.equal(marks.get('SeatLeftBackWing1')?.mesh, marks.get('SeatRightBackWing1')?.mesh)
  for (const side of ['Left', 'Right']) {
    assert.equal(marks.get('Seat' + side + 'Stitches')?.material, 'thread')
    assert.equal(marks.get('Seat' + side + 'BackHeadPad')?.material, 'saddle')
  }
  assert.equal(cabin.instances.filter((i) => i.id.match(/^Pedal\dPad$/)).length, 3)
  assert.equal(cabin.instances.filter((i) => i.id.match(/^Dial.*Lens$/)).length, 4)
})
test('At twelve o’clock the driver reads 100 with the narrow digit on the left', () => {
  const { positions, indices } = cabin.instances.find((i) => i.id === 'DialSpeedMarks')!.mesh
  function stroke(screenX: number) {
    const ray = new Ray(new Vector3(-screenX / 1000, 0.047, 0), new Vector3(0, 0, 1))
    const point = (j: number) => new Vector3().fromArray(positions, 3 * indices[j])
    for (let i = 0; i < indices.length; i += 3)
      if (ray.intersectTriangle(point(i), point(i + 1), point(i + 2), false, new Vector3())) return true
    return false
  }
  assert.deepEqual([-8.2, -4.2, -2, 2, 4.2, 8.2].map(stroke), [false, true, true, true, true, true])
})
test('A ray from Ddial reaches the gauge lens, hand and face before the dashboard', () => {
  const origin = new Vector3(-0.384, 1.02, 0.093)
  const center = new Vector3(-0.281, 0.864, 0.502)
  const a = Math.PI * ((87 / 200) * 1.5 - 0.75)
  const hand = center.add(
    new Vector3(-0.03 * Math.sin(a), 0.03 * Math.cos(a), 0.004).applyAxisAngle(
      new Vector3(1, 0, 0),
      0.19,
    ),
  )
  const ray = new Ray(origin, hand.clone().sub(origin).normalize())
  const hits = new Map<string, number>()
  for (const item of cabin.instances) {
    const { positions, indices } = item.mesh
    const local = matrix(item.matrix)
    const r = ray.clone().applyMatrix4(local.clone().invert())
    const p = new Vector3(),
      v = [new Vector3(), new Vector3(), new Vector3()]
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) v[j].fromArray(positions, 3 * indices[i + j])
      if (r.intersectTriangle(v[0], v[1], v[2], false, p)) {
        const d = p.applyMatrix4(local).distanceTo(origin)
        hits.set(item.id, Math.min(hits.get(item.id) ?? Infinity, d))
      }
    }
  }
  const visible = [...hits.keys()].sort((a, b) => hits.get(a)! - hits.get(b)!)
  assert.deepEqual(visible.slice(0, 3), ['DialSpeedLens', 'DialSpeedNeedle', 'DialSpeedFace'])
})
