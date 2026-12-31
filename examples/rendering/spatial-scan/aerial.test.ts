import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { bilinearResolve } from '@everlight/rendering/features'
import * as lighting from '@everlight/rendering/lighting'
import { aerial, aerialResolve } from './aerial'
import { surveyLighting } from './hybrid-renderer'
import { scanFrame } from './offline'

for (const compute of [true, false]) {
  test(
    'Native aerial resolve is independent of measured light and replaceable, compute=' + compute,
    () => {
      const device = createRecordingDevice({ compute })
      const rig = lighting.projector()
      try {
        const source = scanFrame(0, { size: [1080, 1920], time: 7.68 })
        const { direct, hybrid: policy } = surveyLighting()
        const base = rig.project(source, policy).scene.document
        const inspect = lighting.layers({ hybrid: true })
        const compile = (doc: typeof base) =>
          render.compile(render.parse(render.serialize(doc)), device.capabilities)
        const current = render.define('aerial', base, aerial(), inspect)
        const plan = compile(current)
        const passes = plan.passes.map((p) => p.pass.id)
        const before = (a: string, b: string) =>
          assert(passes.includes(a) && passes.indexOf(a) < passes.indexOf(b), a + ' before ' + b)
        before('lighting.clusters', 'lighting.direct')
        const reference = compile(rig.project(source, direct).scene.document)
        const clusters = (doc: typeof base) => doc.features.find((f) => f.id === 'lighting.clusters')
        assert.deepEqual(clusters(policy), clusters(direct))
        assert.ok(reference.passes.some((p) => p.pass.id === 'lighting.clusters'))
        assert(!reference.passes.some((p) => p.pass.id === 'lighting.publish'))
        const withoutLists = render.define(
          'all.lights',
          current,
          render.remove('lighting.clusters', 'feature'),
        )
        assert(!compile(withoutLists).passes.some((p) => p.pass.id === 'lighting.clusters'))
        before('geometry.emission', 'survey.signal')
        before('survey.signal', 'lighting.direct')
        before('survey.signal', 'lighting.ambient')
        before('sky.background', 'resolve.aerial')
        before('resolve.aerial', 'toneMapping')
        assert(!passes.includes('resolve.bilinear'))
        for (const item of plan.passes) {
          if (item.pass.id.startsWith('lighting.'))
            assert(!item.reads.some((r) => r.read.resource.startsWith('survey.')))
        }
        const changed = compile(
          render.define('edit', current, render.override(aerialResolve({ haze: 0 }))),
        )
        assert.notDeepEqual(changed.document.features, plan.document.features)
        const lensOff = compile(
          render.define('lens.off', current, render.override(aerialResolve({ scattering: 0 }))),
        )
        assert.notDeepEqual(lensOff.document.features, plan.document.features)
        assert.deepEqual(
          lensOff.passes.filter((p) => p.pass.id.startsWith('lighting.')).map((p) => p.pass),
          plan.passes.filter((p) => p.pass.id.startsWith('lighting.')).map((p) => p.pass),
        )
        const plain = render.define(
          'original',
          current,
          render.remove('resolve.aerial', 'feature'),
          bilinearResolve(),
        )
        assert(!compile(plain).passes.some((p) => p.pass.id === 'survey.signal'))
        // Independent diagnostic copies can be scheduled in either order.
        // Restore the exact programs and resource dependencies of the finish.
        const restored = compile(render.define('restored', plain, aerial()))
        const finish = (candidate: typeof plan) =>
          candidate.passes
            .filter((p) => p.feature === 'resolve.aerial')
            .map((p) => p.pass)
            .sort((a, b) => a.id.localeCompare(b.id))
        assert.deepEqual(finish(restored), finish(plan))
        const sequence = restored.passes.map((p) => p.pass.id)
        assert.deepEqual([...sequence].sort(), [...passes].sort())
        for (const id of ['lighting.direct', 'lighting.ambient']) {
          assert(sequence.indexOf('survey.signal') < sequence.indexOf(id))
          assert(sequence.indexOf(id) < sequence.indexOf('resolve.aerial'))
        }
        assert(sequence.indexOf('resolve.aerial') < sequence.indexOf('toneMapping'))
      } finally {
        rig.dispose()
        device.dispose()
      }
    },
  )
}
test('Aerial controls reject nonphysical and unbounded strengths', () => {
  for (const x of [-1, NaN, Infinity, 5]) {
    assert.throws(() => aerialResolve({ weathering: x }))
    assert.throws(() => aerialResolve({ haze: x }))
    assert.throws(() => aerialResolve({ scattering: x }))
  }
})
