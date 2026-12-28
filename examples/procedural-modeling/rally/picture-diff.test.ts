import test from 'node:test'
import assert from 'node:assert/strict'
import { comparePixels, inspectDrive } from './picture-diff'
test('Ranks count pixels once across RGB, exclude alpha, and identify the first worst coordinate', () => {
  const a = new Uint8Array(4 * 20),
    b = a.slice()
  a[0] = 255
  b[0] = 255
  a[3] = 255
  b[6] = 4
  b[43] = 255
  b[41] = 200
  assert.deepEqual(comparePixels(a, b, 5), {
    width: 5,
    height: 4,
    pixels: 20,
    clippedA: 1,
    clippedB: 1,
    mean: 204 / 20,
    p50: 0,
    p95: 4,
    p99: 200,
    max: 200,
    x: 0,
    y: 2,
  })
  assert.throws(() => comparePixels(a, b.slice(4), 5))
})

test('Drive comparison separates cold illumination from differences after an automatic switch', () => {
  const frames = [true, false].flatMap((full) =>
    Array.from({ length: 6 }, (_, motion) => ({
      name: 'F-' + (full ? 'detail-' : 'auto-') + motion,
      motion,
      full,
      sha256: '',
      level: !full && motion === 3 ? 1 : 0,
    })),
  )
  const compare = (start: number) =>
    inspectDrive(
      frames,
      (a) => {
        const v = a.motion === start ? 12 : a.motion === 4 ? 1 : 0
        return { mean: v, p99: v, max: v, x: 4, y: 8 }
      },
      6,
    )
  assert.deepEqual(compare(0).transitions, [3, 4])
  assert.equal(compare(0).beforeSwitch, 1)
  assert.equal(compare(3).beforeSwitch, 0)
  assert.equal(compare(3).identical, 4)
  assert.equal(compare(3).worstMean.index, 3)
  assert.equal(compare(3).observations.at(-1)?.index, 5)
  frames[9].motion++
  assert.throws(() => compare(3))
})
