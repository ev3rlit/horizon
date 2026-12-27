import assert from 'node:assert/strict'
import { test } from 'node:test'
import { room } from '../room'

function tour() {
  const frame = room.create()
  return (action?: string, keys: string[] = []) =>
    frame({ time: 0, dt: 1 / 60, keys: new Set(keys), action })
}

test('D06 sees the room from the centre of the polished sphere and leaves the probe fixed during walkthrough', () => {
  const step = tour()
  const first = step()
  const globe = first.instances.find((o) => o.id === 'orb')!
  assert.deepEqual(first.probes![0].position, globe.position)
  const walking = step(undefined, ['KeyW', 'ArrowRight'])
  assert.notDeepEqual(walking.eye, first.eye)
  assert.notDeepEqual(walking.target, first.target)
  assert.equal(walking.probes, first.probes)
  assert.equal(walking.meshes, first.meshes)
  for (let i = 0; i < 480; i++) {
    const { eye, target } = step(undefined, ['KeyW', 'KeyD', 'ArrowRight', 'ArrowUp'])
    assert.ok(Math.abs(eye[0]) <= 3.52 && eye[2] >= 1.08 && eye[2] <= 4.72)
    assert.ok(target.every(Number.isFinite))
  }
  for (let i = 1; i < 4; i++) {
    const shot = step('시점 변경')
    assert.notDeepEqual(shot.eye, first.eye)
    assert.equal(shot.cut, true)
    assert.equal(step().cut, false)
  }
  const reset = step('시점 변경')
  assert.deepEqual(reset.eye, first.eye)
  assert.deepEqual(reset.target, first.target)
})

test('D06 contact masks affect only the ambient pass and keep the tile extents fixed', () => {
  const step = tour()
  const on = step()
  const off = step('AO 전환')
  const masks = on.instances.filter((o) => o.mesh.startsWith('contact-'))
  assert.equal(masks.length, 6 * 9 + 4)
  const alpha: number[] = []
  for (const object of masks) {
    const plain = off.instances.find((o) => o.id === object.id)
    assert.deepEqual(plain, { ...object, mesh: 'box' })
    const mesh = on.meshes!.find((m) => m.id === object.mesh)!
    assert.ok(mesh.positions.every((v) => Math.abs(v) <= 0.5))
    for (let i = 3; i < mesh.colors!.length; i += 4) alpha.push(mesh.colors![i])
  }
  assert.ok(alpha.every((v) => v > 0 && v <= 1))
  assert.ok(alpha.some((v) => v < 0.2))
  assert.ok(alpha.some((v) => v === 1))
  assert.deepEqual(step('AO 전환').instances, on.instances)
  assert.deepEqual(step('직접광만').instances, off.instances)
})
