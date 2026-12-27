import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { audit } from '../verify-view'
import { base, edited } from './parts'
import { buildCar, changeWing } from './car'
import { studio, documentFor, showroom } from './scene'
import { camera, motion, sweep } from './camera'
import { paint, textures } from './paint'
const car = buildCar()
test('Partial preview and committed fender match a fresh assembly and retain other prototype identities', () => {
  const s = { ...base, flare: 12 }
  const preview = changeWing(car, s, true),
    next = changeWing(preview, s, false)
  const count = (a: typeof car) => a.parts.find((p) => p.id === 'LeftFrontFender')!.mesh.indices.length
  assert.equal(count(preview) * 4, count(next))
  assert.deepEqual(
    next.parts.filter((p, i) => p.mesh !== car.parts[i].mesh).map((p) => p.id),
    ['LeftFrontFender', 'LeftFrontLip', 'LeftFrontReturn'],
  )
  const all = buildCar(s)
  for (const [i, p] of all.parts.entries()) {
    const q = next.parts[i]
    assert.equal(q.id, p.id)
    assert.deepEqual(q.mesh.positions, p.mesh.positions)
    assert.deepEqual(q.mesh.indices, p.mesh.indices)
    assert.deepEqual(q.mesh.normals, p.mesh.normals)
  }
})
test('Left wing edit preserves the opposite positions, right hub and bonnet edge', () => {
  const model = car.artifact(),
    changed = buildCar({ ...base, flare: 12 }).artifact()
  const find = (a: typeof model, id: string) => a.instances.find((i) => i.id === id)!
  for (const id of ['RightFrontFender', 'RightFrontBoss', 'BonnetPanel', 'LeftLightBucket'])
    assert.deepEqual(find(model, id), find(changed, id))
  const min = (a: typeof model) =>
    Math.min(...find(a, 'LeftFrontFender').mesh.positions.filter((_, i) => i % 3 === 0))
  assert.ok(Math.abs(min(model) + 0.92) < 1e-7)
  assert.ok(Math.abs(min(changed) + 0.932) < 1e-7)
  assert.equal(textures()[0].encoding, 'color')
  assert.throws(() => paint({ ...model.instances[0], material: 'unregistered' }, base))
  assert.deepEqual(paint(find(model, 'LeftLightBulb'), edited).emissive, [30, 25, 16])
  assert.deepEqual(paint(find(model, 'LeftLightBulb'), base).emissive, [0, 0, 0])
})
test('All camera paths have stable endpoints and no missing frame', () => {
  for (let i = 0; i < 600; i++) assert.ok(motion(i).camera.rotation.every(Number.isFinite))
  for (let i = 0; i < 120; i++) assert.ok(sweep(i).position.every(Number.isFinite))
  assert.throws(() => motion(600))
  assert.equal(motion(199).state.steer, 0.55)
})
for (const compute of [false, true])
  test('Both shader paths submit, pose and paint preserve geometry, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute }),
      log = audit(device),
      renderer = showroom(log.wrapped),
      make = studio()
    const view = await renderer.view({
      world: make(car.artifact(), base, 'studio'),
      camera: camera('Bfront'),
      size: [1280, 720],
      id: 'rally',
      document: documentFor('studio'),
      jitter: false,
    })
    view.render({ time: 0, delta: 1 / 60 })
    assert.ok(log.take().some((w) => w.label === 'scene.vertices'))
    for (const s of [
      { ...base, steer: 0.48, revision: 1 },
      { ...base, red: true, revision: 2 },
    ]) {
      await view.update({ world: make(car.artifact(s), s, 'studio') })
      view.render({ time: s.revision / 60, delta: 1 / 60 })
      assert.ok(view.inspect().execution.submitted)
      assert.deepEqual(
        log.take().filter((x) => /vertices|indices/.test(x.label)),
        [],
      )
    }
    view.dispose()
    renderer.dispose()
    assert.equal(log.finish().remaining, 0)
    device.dispose()
  })
