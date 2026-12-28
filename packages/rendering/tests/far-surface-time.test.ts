import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compilePlan, feature, pass, texture, lifetime, write, wgsl } from '../src/index'
import { createRecordingDevice } from '../src/device/recording'
import { linkProgram } from '../src/shader'
import { resolvedBy } from './gpu/temporal.world'
import {
  farTemporalResolve,
  nextSample,
  historyTokens,
  motion,
  reproject,
  accumulate,
  chooseOwner,
  slide,
} from '../src/far/surface'

for (const compute of [true, false])
  test('temporal resolver checks the previous owner before using the cubic kernel ' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const owner = feature(
        'test.owner',
        { category: 'geometry', description: 'Tokens' },
        texture('far.owner', {
          format: 'rgba8unorm',
          description: 'History ID',
          meaning: 'Four ownership bytes',
          lifetime: lifetime.history(1),
        }),
        pass.image('test.stamp', {
          writes: [write('far.owner', { as: 'token' })],
          program: wgsl`fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }`,
        }),
      )
      const plan = compilePlan(resolvedBy(farTemporalResolve(), owner), device.capabilities)
      const passes = plan.passes.filter((r) => r.pass.id === 'temporal.accumulate')
      assert.equal(passes.length, 1)
      assert.equal(passes[0].pass.reads?.filter((r) => r.resource === 'far.owner').length, 2)
      assert.ok(linkProgram(passes[0], 0, plan, device.language).key)
    } finally {
      device.dispose()
    }
  })

test('T5: other eyes and rejected display requests cannot move a view clock', () => {
  const frame = {
    size: [1920, 1080],
    scale: [1, 1],
    generation: 1,
    lineage: 'valley',
    time: 2,
    sameScope: true,
    sameProjectionModel: true,
    continuity: 'continuous',
  } as const
  let last = nextSample(null, frame).accept(3)
  for (let i = 1; i <= 65; i++) {
    const pending = nextSample(last, frame)
    nextSample(null, frame).accept(i)
    assert.equal(nextSample(last, frame).phase, i % 64)
    assert.equal(pending.phase, i % 64)
    assert.throws(() => pending.accept(last.submission))
    last = pending.accept(i + 3)
  }
  assert.throws(() => nextSample(last, { ...frame, scale: [2, 3] }))
  assert.equal(nextSample(last, { ...frame, size: [3840, 2160] }).phase, 0)
  assert.equal(nextSample(last, { ...frame, continuity: 'cameraCut' }).phase, 0)
})

test('local history rejects an edited tap even at equal depth, and clips only compatible colors', () => {
  const token = historyTokens(),
    a = token('ridge', 1, 'point'),
    b = token('ridge', 2, 'point')
  assert.notEqual(a, b)
  assert.equal(a, token('ridge', 1, 'point'))
  const black = [0, 0, 0] as const,
    bright = [40, 40, 40] as const,
    limited = [1, 1, 1] as const
  const tap = { token: a, depth: 2, value: bright, weight: 1 }
  assert.equal(accumulate(black, a, [1, 3], black, limited, [tap, { ...tap, token: b }]).weight, 1)
  assert.equal(accumulate(black, a, [1, 3], black, limited, [tap], 1).value[0], 0.5)
  assert.deepEqual(reproject([0.75, 0.25], motion([0.75, 0.25], [0.5, 0.5])), [0.5, 0.5])
  assert.equal(reproject([0.75, 0.25], null), null)
  assert.equal(reproject([0.75, 0.25], [-1, 0]), null)
})
test('a single owner for stochastic and dither transitions, independent previous morph', () => {
  for (const mode of ['stochastic', 'dither'] as const) {
    assert.equal(chooseOwner(false, true, 0, [0, 0], 2, 3, mode), 'new')
    assert.equal(chooseOwner(true, false, 1, [0, 0], 2, 3, mode), 'old')
    for (let k = 0; k <= 128; k++) {
      let hits = 0
      for (let p = 0; p < 16384; p++)
        if (chooseOwner(true, true, k / 128, [p % 128, p >> 7], 2, 3, mode) === 'new') hits++
      assert.equal(hits, k * 128)
    }
  }
  assert.deepEqual(slide([0, 0, 0], [1, 2, 3], 0.5, [[0, 0, 0], [1, 2, 3], 1]), {
    now: [0.5, 1, 1.5],
    previous: [1, 2, 3],
  })
})
