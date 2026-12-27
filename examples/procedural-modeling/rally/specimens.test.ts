import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { photoRenderer } from './photography'
import { specimenDocument, specimenCamera, specimenWorld, markedEnvironment } from './specimens'
import { verifyScale } from './diagnose'
import { coatCode } from './paint'
test('Coat 12/15 and 2/15 share one byte and equivalent inputs have one code', () => {
  assert.equal(coatCode(0.12), coatCode(0.15))
  assert.equal(16 * 15 * coatCode(0.8) + 15 * coatCode(0.12), 194)
})
for (const compute of [false, true])
  test('Retained card, glass and exposure targets, compute=' + compute, async () => {
    const d = createRecordingDevice({ compute }),
      env = markedEnvironment('axes')
    const renderer = photoRenderer(d, env)
    try {
      const view = await renderer.view({
        id: 'cards',
        world: specimenWorld(env),
        document: specimenDocument(env),
        size: [320, 180],
        camera: specimenCamera,
        retain: true,
        jitter: false,
      })
      try {
        view.render({ time: 0, delta: 1 / 60 })
        assert.ok(view.inspect().passes.some((p) => p.pass === 'rally.measure' && p.state === 'ran'))
        assert.ok(view.inspect().passes.some((p) => p.pass === 'glass.compose' && p.state === 'ran'))
      } finally {
        view.dispose()
      }
    } finally {
      renderer.dispose()
      d.dispose()
    }
  })

test('One display transform and one stop are independently required at both sensitivities', () => {
  const scale = (iso: number) =>
    Array.from({ length: 16 }, (_, i) => {
      const v = i ? 2 ** i : 0
      const encoded = i / 15
      const c = encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
      return [v, (v * iso) / 10000, c, encoded]
    })
  const base = scale(100),
    twice = scale(200)
  verifyScale(base, twice)
  assert.throws(() => verifyScale(base, base), /Exposure/)
  const wrong = twice.map(([v, l, d, e]) => [v, l, d, 1.055 * e ** (1 / 2.4) - 0.055])
  wrong[0][3] = 0
  assert.throws(() => verifyScale(base, wrong), /Incorrect sRGB/)
  assert.throws(() => verifyScale(base, twice.slice(0, 15)))
})
