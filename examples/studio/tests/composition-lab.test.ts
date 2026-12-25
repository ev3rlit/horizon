import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DeformationField, type SurfaceContact } from '../../../packages/terrain-deformation/src/index'
import { instruments } from '../deformation/composition'
import { brushes, cellSize, contactLab } from '../../../works/contacts'
import { openCatalogs } from '../../../packages/engine/src/game-data'
import catalog from '../../../works/data/catalog.json' with { type: 'json' }
import {
  after,
  compileGame,
  component,
  divide,
  emit,
  entity,
  event,
  game,
  increment,
  payload,
  seconds,
  when,
  type Output,
} from '../../../packages/engine/src/composition'

test('One input returns one detached batch. The observer also sees the later output at its due time', () => {
  const plan = compileGame(
    game(
      entity(
        'Rod',
        component('count', 0),
        when(event('cast'), emit('splash', payload()), after(seconds(1), emit('ripple', payload()))),
        when(event('reel'), increment('count', 1)),
      ),
    ),
  )
  const observed: Output[] = []
  const run = plan.create({ onEmit: (effect) => observed.push(effect) })
  const first = run.send('cast', 3)
  assert.deepEqual(first, observed)
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first[0]))
  run.advanceTo(1)
  assert.equal(observed.length, 2)
  assert.equal(observed[1].time, 1)
  assert.deepEqual(run.send('reel'), [])
  const second = run.send('cast', 4)
  assert.equal(second[0].value, 4)
  assert.deepEqual(
    first.map((effect) => effect.name),
    ['splash'],
  )
  assert.deepEqual(plan.create().send('cast', 3), first)
})

test('Division rejects a zero denominator by declaration path. Dynamic failure leaks no queued effects', () => {
  const broken = game(entity('Probe', when(event('speed'), emit('time', divide(1, 0)))))
  assert.throws(() => compileGame(broken), /entities.0.rules.0.*0으로/)
  const run = compileGame(
    game(entity('Probe', when(event('speed'), emit('distance', 2), emit('time', divide(2, payload()))))),
  ).create()
  assert.throws(() => run.send('speed', 0), /entities.0.rules.0.*0으로/)
  assert.deepEqual(
    run.send('speed', 4).map((x) => x.value),
    [2, 0.5],
  )
})

test('An edited TSV row affects only its brush. Tap, hold, sweep and common load keep distinct semantics', () => {
  const draft = structuredClone(catalog)
  const boot = draft.rows.find((row) => row.id === 'boot')!
  boot.dwell = '150ms'
  const instance = instruments(openCatalogs(draft))
  const position = { x: 0, z: 0 }
  assert.equal(instance.tool('boot').contact(position).duration, 0.15)
  assert.equal(instance.tool('tire').contact(position).duration, 0.22)
  instance.force(1610)
  for (const brush of brushes) {
    const tool = instance.tool(brush)
    assert.equal(tool.contact(position).normalForce, 1610)
    assert.equal(tool.contact(position, 0.08).duration, 0.08)
    assert.equal(tool.contact({ ...position, from: { x: 0.44, z: 0 } }).duration, 0.5)
  }
  assert.equal(instruments().tool('boot').contact(position).normalForce, 790)
  boot.stride = 0
  assert.throws(() => contactLab(openCatalogs(draft)), /stride/)
})

// Measured coordinates and brush parameters of the original comparison surface.
// Keep this independent of the table parser and the contact system.
const reference: Record<(typeof brushes)[number], SurfaceContact[]> = {
  boot: [
    { x: -0.118, z: -0.383, yaw: -0.15, foot: 'left' },
    { x: -0.064, z: 0.374, yaw: -0.12, foot: 'left' },
    { x: 0.108, z: -0.012, yaw: 0.18, foot: 'right' },
  ].map((p) => ({
    ...p,
    foot: p.foot as 'left' | 'right',
    brush: 'boot',
    width: 0.136,
    length: 0.306,
    duration: 0.22,
    normalForce: 790,
  })),
  tire: [
    {
      brush: 'tire',
      x: 0.136,
      z: 0.72,
      from: { x: -0.136, z: -0.72 },
      yaw: Math.atan2(0.136, 0.72),
      width: 0.207,
      length: 0.238,
      duration: Math.hypot(0.272, 1.44) / 0.88,
      normalForce: 790,
    },
  ],
  ellipse: [
    { x: -0.076, z: 0.225 },
    { x: 0.063, z: -0.14 },
  ].map((p) => ({
    ...p,
    brush: 'ellipse',
    width: 0.173,
    length: 0.173,
    duration: 0.22,
    normalForce: 790,
  })),
}
for (const brush of brushes)
  test('Every deformed cell matches the original ' + brush + ' example on all three materials', () => {
    const tool = instruments().tool(brush)
    for (const material of ['snow', 'mud', 'sand'] as const) {
      const original = new DeformationField({ material, cellSize: 0.004 })
      const revised = new DeformationField({ material, cellSize })
      for (const contact of reference[brush]) original.apply(contact)
      for (const sample of tool.examples) revised.apply(tool.contact(sample))
      assert.deepEqual(revised.stats, original.stats)
      let compared = 0
      for (let z = -12; z < 12; z++)
        for (let x = -12; x < 12; x++) {
          const cell = original.tile(x, z)
          if (cell) {
            assert.deepEqual(revised.tile(x, z)?.data, cell.data)
            compared++
          }
        }
      assert.ok(compared > 0)
      assert.equal(compared, original.stats.tiles)
    }
  })
