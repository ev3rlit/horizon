import assert from 'node:assert/strict'
import test from 'node:test'
import { seconds, type Result } from '../packages/engine/src/composition'
import {
  type LayerSample,
  compileVfx,
  emission,
  space,
  vfx,
  after,
  delay,
  lightFlash,
  sparks,
  shockwave,
  impactVfx,
  dust,
  parallel,
  replaceLayer,
} from '../packages/engine/src/vfx'

const sample = <T>(r: Result<T>) => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const planned = vfx(
  'Dock',
  parallel(after('light', sparks('spray', 4)), lightFlash('light')),
  delay(seconds(0.01), after('spray', shockwave('crest'))),
  replaceLayer(sparks('spray', 3)),
)
test('inspect layer envelopes before choosing a space, seed or contact point', () => {
  const plan = compileVfx(planned)
  assert.deepEqual(plan.order, ['spray', 'light', 'crest'])
  const profile = sample(plan.sample(0.0000005))
  assert.equal(profile.time, 0.000001)
  assert.deepEqual(
    profile.layers.map(({ id, count, age }) => [id, count, age]),
    [
      ['spray', 3, 0.000001],
      ['light', 1, 0.000001],
    ],
  )
  assert.deepEqual(
    sample(plan.sample(0.09)).layers.map((l) => l.id),
    ['spray'],
  )
  assert.deepEqual(sample(plan.sample(0.35)).layers, [])
  assert.deepEqual(sample(plan.sample(0.359999)).layers, [])
  assert.deepEqual(sample(plan.sample(0.36)).layers, [
    { id: 'crest', count: 1, age: 0, radius: 0.04, opacity: 0.9 },
  ])
  assert.deepEqual(sample(plan.sample(0.68)).layers, [])
  assert.ok(Object.isFrozen(profile.layers[0]))
  assert.deepEqual(sample(compileVfx(vfx('Empty')).sample(0)), { time: 0, layers: [] })
  const bad = plan.sample(NaN)
  assert.ok(!bad.ok && bad.error.code === 'vfx.time')
  assert.deepEqual(bad.error.path, ['time'])
  assert.deepEqual(sample(plan.sample(0.000001)), profile)
})

test('unspawned samples match every live layer on backward seeks without disturbing the simulation buffer', (t) => {
  let count = 0
  for (const source of [planned, impactVfx(), vfx('After', after('flash', dust()), lightFlash())]) {
    const plan = compileVfx(source)
    const points = plan.createBuffer()
    for (const seed of [1, 98765]) {
      const shot = sample(plan.spawn(emission(space('Cliff', 'm'), [1, 2, 3], [0, 1, 2], seed)))
      for (let i = 0; i < 437; i++) {
        const time = ((i * 761) % 1234) / 1000
        const frame = sample(shot.read(time))
        const profile = sample(plan.sample(time))
        assert.equal(profile.time, frame.time)
        assert.deepEqual(
          profile.layers,
          frame.layers.map(({ id, age, opacity, radius, points }) => ({
            id,
            age,
            opacity,
            radius,
            count: points.length,
          })),
        )
        sample(plan.sample(time + 1))
        sample(shot.readInto(points, time))
        for (const [index, row] of plan.layers.entries()) {
          const layer: LayerSample | undefined = profile.layers.find((l) => l.id === row.id)
          assert.equal(points.ages[index], layer?.age ?? -1)
          assert.equal(points.radii[index], layer?.radius ?? 0)
          assert.equal(points.opacities[index], layer?.opacity ?? 0)
        }
        count++
      }
    }
  }
  t.diagnostic(count + ' profiles sampled')
})
