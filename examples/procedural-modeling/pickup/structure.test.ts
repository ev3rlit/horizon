import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld } from '../../../packages/rendering/src/host'
import { assemble, type Pickup } from './assembly'
import { chassis } from './structure'
import { defaults, keys, presets, parameters, edit } from './parameters'
import { source, values } from './source'

function range(p: Pickup, id: string) {
  const item = p.artifact.instances.find((i) => i.id === id)!
  const z = item.mesh.positions.filter((_, j) => j % 3 === 2)
  return [
    Math.round((item.matrix[11] + Math.min(...z)) * 1000),
    Math.round((item.matrix[11] + Math.max(...z)) * 1000),
  ]
}
test('a single source edit stretches panels and moves both axle ends, tubs and gate on existing geometry', (t) => {
  const session = assemble(chassis)
  t.after(session.dispose)
  const initial = session.evaluate(defaults)
  const moved = session.evaluate({ ...defaults, bedLength: 1900 })
  assert.equal(moved.dimensions.wheelbase - initial.dimensions.wheelbase, 320)
  assert.deepEqual(range(initial, 'deck'), [1040, 2620])
  assert.deepEqual(range(moved, 'deck'), [1040, 2940])
  for (const id of [
    'wheel_rubberRearL',
    'wheel_rubberRearR',
    'tub_linerL',
    'tub_linerR',
    'gate_body',
    'step_dark',
  ]) {
    assert.deepEqual(
      range(moved, id),
      range(initial, id).map((n) => n + 320),
    )
  }
  assert.deepEqual(range(moved, 'inside_linerR'), [1040, 2940])
  assert.deepEqual(range(initial, 'wheel_rubberFrontR'), range(moved, 'wheel_rubberFrontR'))
  assert.deepEqual(moved.rebuilt, ['frame', 'inside'])
  assert.equal(initial.dimensions.cabEnd, moved.dimensions.cabEnd)
  assert.equal(
    initial.artifact.instances.find((i) => i.id === 'wheel_rubberRearR')!.mesh,
    moved.artifact.instances.find((i) => i.id === 'wheel_rubberFrontL')!.mesh,
  )
  assert.equal(modelWorld(moved.artifact).instances.length, moved.artifact.instances.length)
  assert.deepEqual(session.path('bedLength'), ['program', 'compose', 0, 'options', 'bedLength'])
  assert.equal(session.doc.read().model.plan.source.program.compose[0].options.bedLength, 1900)
})
test('all presets round trip as native modeling sources and boundaries constrain both directions', () => {
  assert.equal(keys.length, 17)
  for (const p of presets)
    assert.deepEqual(values(JSON.parse(JSON.stringify(source(p.values)))), p.values)
  assert.equal(edit({ ...defaults, rim: 22 }, 'tire', 740).tire, 780)
  assert.equal(edit({ ...defaults, tire: 740 }, 'rim', 22).rim, 20)
  for (const change of [
    { tire: 740, rim: 22 },
    { bodyHeight: 790, hoodHeight: 805 },
    { bedLength: 1751 },
    { tire: NaN },
    { alien: 1 },
  ]) {
    assert.equal(parameters.safeParse({ ...defaults, ...change }).success, false)
  }
  assert.throws(() => values({ ...source(), outputs: ['alien'] }))
})
test('the outer blocks touch the ground and the frame follows its own datum', (t) => {
  const session = assemble(chassis)
  t.after(session.dispose)
  for (const tire of [740, 810, 880])
    for (const tread of [235, 275, 315]) {
      const { artifact, dimensions } = session.evaluate({ ...defaults, tire, tread, clearance: tread })
      const height = (id: string) => {
        const { matrix, mesh } = artifact.instances.find((i) => i.id === id)!
        let lo = Infinity
        for (let i = 1; i < mesh.positions.length; i += 3) lo = Math.min(lo, mesh.positions[i])
        return (lo + matrix[10]) * 1000
      }
      for (const place of ['FrontR', 'RearL']) assert.ok(Math.abs(height('wheel_tread' + place)) < 0.001)
      assert.ok(Math.abs(height('frame_liner') - dimensions.clearance) < 0.001)
    }
})
