import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { evaluateField } from '../../../packages/rendering/src/features'
import { decodeEnvironment } from '../rally/environment'
import { photoRenderer } from '../rally/photography'
import { defaults, layout } from './parameters'
import { truck } from './truck'
import { lens, shots, pivot, contact, ground, stage } from './studio'

test('ground contacts follow the rear tyre, retaining the front pair', () => {
  const before = layout(defaults),
    after = layout({ ...defaults, bedLength: 2110 })
  for (const d of [before, after]) {
    const sample = evaluateField(contact, { inputs: ground(d) })
    for (const a of d.axles)
      for (const side of [-1, 1]) {
        assert.ok(Number(sample((side * a.track) / 1000, 0, a.station / 1000)) < 0.02)
      }
    assert.ok(Number(sample(d.track / 1000, 0, (d === before ? after : before).rear / 1000)) > 0.9)
  }
})
for (const compute of [true, false])
  test('recorded pickup preview, surface change and disposal, compute=' + compute, async () => {
    const env = await decodeEnvironment(
      'studio',
      readFileSync(new URL('../rally/lighting/studio.rgba16f.gz', import.meta.url)),
    )
    const device = createRecordingDevice({ compute })
    const renderer = photoRenderer(device, env),
      assembly = truck()
    try {
      const set = stage(env)
      const initial = set.world(assembly.evaluate(defaults))
      const view = await renderer.view({
        id: 'talus',
        world: initial,
        document: set.document,
        camera: lens(shots.rear.eye, pivot('rear'), 16 / 9),
        size: [384, 216],
        jitter: true,
      })
      try {
        for (const [i, n] of [1580, 1740, 2130, 1580].entries()) {
          const w = set.world(assembly.evaluate({ ...defaults, bedLength: n }), i !== 2, i + 1)
          assert.deepEqual(w.lights, initial.lights)
          assert.deepEqual(w.probes, initial.probes)
          if (i) await view.update({ world: w })
          view.render({ time: i / 60, delta: 1 / 60, cut: true })
          assert.ok(view.inspect().execution.submitted)
        }
      } finally {
        view.dispose()
      }
    } finally {
      assembly.dispose()
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
