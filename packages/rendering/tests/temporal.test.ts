import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import { accumulateOverTime, renderScales, temporalResolve } from '../src/features'
import { compilePlan, feature, pass, texture, wgsl, write } from '../src/index'
import { jitterPhases } from '../src/host'
import { linkProgram } from '../src/shader'
import { plain, temporal } from './gpu/temporal.world'

const { capabilities } = createRecordingDevice()
const idsOf = (document: ReturnType<typeof plain>) =>
  compilePlan(document, capabilities).passes.map((item) => item.pass.id)

test('the temporal resolve takes the place of the plain one and touches nothing else', () => {
  const [before, after] = [idsOf(plain()), idsOf(temporal())]
  const own = ['temporal.prepare', 'temporal.accumulate', 'temporal.sharpen']
  const gone = before.filter((id) => !after.includes(id))
  assert.equal(gone.length, 1)
  assert.match(gone[0], /^resolve/)
  assert.deepEqual(
    after.filter((id) => !before.includes(id)),
    own,
  )
  // At the place of the pass that is gone.
  const at = before.indexOf(gone[0])
  assert.deepEqual(after, [...before.slice(0, at), ...own, ...before.slice(at + 1)])
})

test('noise and textures know whether frames are averaged', () => {
  const code = (document: ReturnType<typeof plain>) => JSON.stringify(document)
  // The slots say so, and their neutral values stay in place without the resolve.
  assert.ok(code(plain()).includes('temporal.phase') && !code(plain()).includes('temporal.sequence'))
  assert.ok(code(temporal()).includes('temporal.sequence'))
})

for (const compute of [true, false]) {
  test(`divergent background restarts only in the selected resolve, compute ${compute}`, () => {
    const device = createRecordingDevice({ compute })
    try {
      function programs(options: Parameters<typeof temporal>[0]) {
        const plan = compilePlan(temporal(options), device.capabilities)
        return plan.passes
          .filter(({ pass }) =>
            ['temporal.prepare', 'temporal.accumulate', 'temporal.sharpen'].includes(pass.id),
          )
          .map((row) => linkProgram(row, 0, plan, device.language))
      }
      const usual = programs({})
      const explicit = programs({ rejectDivergentHistory: false })
      const selected = programs({ rejectDivergentHistory: true })
      const fresh = programs({ freshBackground: true })
      const both = programs({ freshBackground: true, rejectDivergentHistory: true })
      assert.equal(selected.length, 3)
      const keys = (list: typeof selected) => list.map((p) => p.key)
      assert.deepEqual(keys(explicit), keys(usual))
      assert.deepEqual(keys(programs({ freshBackground: false })), keys(usual))
      const sky = programs({ limitSkyOutliers: true })
      assert.deepEqual(keys(programs({ limitSkyOutliers: false })), keys(usual))
      assert.notEqual(sky[2].key, usual[2].key)
      assert.deepEqual(keys(sky).slice(0, 2), keys(usual).slice(0, 2))
      assert.deepEqual(idsOf(temporal({ limitSkyOutliers: true, sharpness: 0 })), idsOf(temporal()))
      assert.deepEqual(
        programs({ limitSkyOutliers: true, freshBackground: true })[2].bindings,
        fresh[2].bindings,
      )
      const limited = programs({ limitMovingHighlights: true })
      const all = programs({
        freshBackground: true,
        limitMovingHighlights: true,
        rejectDivergentHistory: true,
      })
      assert.deepEqual(keys(programs({ limitMovingHighlights: false })), keys(usual))
      assert.deepEqual(keys(limited).slice(0, 2), keys(usual).slice(0, 2))
      assert.deepEqual(keys(all).slice(0, 2), keys(selected).slice(0, 2))
      assert.deepEqual(limited[2].bindings, fresh[2].bindings)
      assert.deepEqual(all[2].bindings, fresh[2].bindings)
      assert.equal(new Set([usual, limited, fresh, all].map((p) => p[2].key)).size, 4)
      assert.deepEqual(idsOf(temporal({ limitMovingHighlights: true, sharpness: 0 })), idsOf(temporal()))
      assert.deepEqual(keys(fresh).slice(0, 2), keys(usual).slice(0, 2))
      assert.deepEqual(keys(both).slice(0, 2), keys(selected).slice(0, 2))
      assert.equal(fresh[2].key, both[2].key)
      assert.notEqual(fresh[2].key, usual[2].key)
      assert.deepEqual(idsOf(temporal({ freshBackground: true })), idsOf(temporal()))
      for (let i = 0; i < selected.length; i++) {
        assert.equal(selected[i].key === usual[i].key, i === 2)
        assert.deepEqual(selected[i].bindings, usual[i].bindings)
      }
      assert.deepEqual(idsOf(temporal({ rejectDivergentHistory: true })), idsOf(temporal()))
    } finally {
      device.dispose()
    }
  })
}

test('a smaller render size gets more places inside of the pixel', () => {
  const phases = Object.values(renderScales).map(([a, b]) => jitterPhases((1080 * a) / b, 1080))
  assert.deepEqual(phases, [8, 18, 23, 32, 72])
})

test('any signal of the scene can be averaged over time', () => {
  const signal = feature(
    'mine.signal',
    { category: 'lighting', description: 'A signal of a quarter of the pixels.' },
    texture('mine.fresh', { description: 'One sample.', format: 'r16float', meaning: 'share' }),
    pass.image('mine.fresh', {
      writes: [write('mine.fresh', { as: 'value' })],
      program: wgsl`fn kernel(id: vec3u) -> Out { return Out(vec4f(0.5)); }`,
    }),
    ...accumulateOverTime({
      ...{ id: 'mine.mean', source: 'mine.fresh', format: 'r16float' },
      ...{ description: 'The mean.', meaning: 'share' },
    }),
    pass.image('mine.end', {
      effect: true,
      reads: [{ resource: 'mine.mean', as: 'source' }],
      writes: [write('scene.reactive', { as: 'value' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out { return Out(textureLoad(source, vec2i(id.xy), 0)); }
      `,
    }),
  )
  // Two features may bring the same modules, and one works without a temporal resolve.
  for (const document of [plain(signal), temporal({}, signal)])
    assert.ok(idsOf(document).includes('mine.mean.accumulate'))
})

test('options outside of their range are refused', () => {
  assert.throws(() => temporalResolve({ frames: 1 }))
  assert.throws(() => temporalResolve({ detail: 1 }))
})
