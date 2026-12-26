import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import { cascadedShadows, shadowMask } from '../src/features'
import { casterLevels } from '../src/features/shadow/bounds'
import { compilePlan } from '../src/index'
import { linkProgram } from '../src/shader'
import { shadowDocument } from './gpu/shadow.kit'

/** Project a texel of an upper bound down to the interval in the original map.
 * Reduction is separable. Check both sides for every possible receiver pixel,
 * including the subpixel limits and the clamped border. */
function footprint(x: number, level: number, edge: number) {
  const stages = casterLevels.slice(0, level + 1)
  const size = stages.reduce((v, stage) => v * stage.stride, 1)
  let low = Math.floor(x / size),
    high = low
  for (const { stride, border } of stages.reverse()) {
    low = low * stride - border
    high = (high + 1) * stride + border - 1
  }
  return [Math.max(low, 0), Math.min(high, edge - 1)]
}

test('the fine bound contains the cone cutoff and all four comparison taps, and the outer one contains the entire blocker search', () => {
  for (const edge of [512, 1024, 2048, 4096]) {
    for (let x = 0; x < edge; x++) {
      const [a, b] = footprint(x, 0, edge)
      const [c, d] = footprint(x, 1, edge)
      // The limits include origin x exactly and the last point strictly below x+1.
      for (const origin of [x, x + 1 - 1e-8]) {
        for (const sign of [-1, 1]) {
          const compare = Math.floor(origin + sign * 1.5 - 0.5)
          const cone = Math.floor(origin + sign * 2.5)
          const far = Math.floor(origin + sign * 24)
          for (const v of [compare, compare + 1, cone]) {
            const i = Math.min(edge - 1, Math.max(0, v))
            assert.ok(a <= i && i <= b)
          }
          const j = Math.min(edge - 1, Math.max(0, far))
          assert.ok(c <= j && j <= d)
        }
      }
    }
  }
})

for (const compute of [true, false]) {
  test(`bounds belong to soft shadows even without the static cache, compute ${compute}`, () => {
    const device = createRecordingDevice({ compute })
    try {
      for (const soft of [true, false]) {
        const document = shadowDocument(
          'bound',
          cascadedShadows({
            count: 6,
            resolution: 4096,
            cache: false,
            soft,
            litBounds: true,
            maximumPenumbra: 128,
          }),
          shadowMask(),
        )
        const plan = compilePlan(document, device.capabilities)
        const reductions = plan.passes.filter((row) => /^shadow\.(farPeaks|peaks)\d+$/.test(row.pass.id))
        assert.equal(reductions.length, soft ? 12 : 0)
        const sun = plan.passes.find((row) => row.pass.id === 'shadow.sun')!
        assert.equal(
          sun.reads.some((r) => r.read.resource === 'shadow.farPeaks'),
          soft,
        )
        for (const row of [...reductions, sun]) linkProgram(row, 0, plan, device.language)
      }
    } finally {
      device.dispose()
    }
  })
}
