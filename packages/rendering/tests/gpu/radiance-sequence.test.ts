import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import { analytic } from '../../tools/radiance-film'
import { pose, type ScreenHost } from './radiance-screen.entry'

const entry = fileURLToPath(new URL('./radiance-screen.entry.ts', import.meta.url))
// Independent integration of the exterior panel over the four integer grid
// corners of each patch. No Field queries, GI receivers or GPU data are used.
function corner(x: number, y: number) {
  const a = Math.hypot(2, x),
    b = Math.hypot(2, y)
  return 0.5 * ((x / a) * Math.atan(y / a) + (y / b) * Math.atan(x / b))
}
function lamp(x: number, y: number) {
  const left = 4.625 - x,
    right = 5.375 - x,
    lo = -0.75 - y,
    hi = 0.75 - y
  return 100 * (corner(right, hi) - corner(left, hi) - corner(right, lo) + corner(left, lo))
}
const bounce = Array.from({ length: 32 }, (_, k) => {
  const x = (k % 8) - 4,
    y = Math.floor(k / 8) - 2
  return ((lamp(x, y) + lamp(x + 1, y) + lamp(x, y + 1) + lamp(x + 1, y + 1)) * 0.125) / Math.PI
})
const ids = Array.from({ length: 160 }, (_, i) => 540 * 1920 + 12 * i + 6)
const levels = Array.from({ length: 32 }, (_, i) => (i === 25 ? 28 : 1 + ((i * 17 + 703) % 13)))

for (const api of ['webgpu', 'webgl2'] as const)
  test('Temporal residual, off-screen GI and recovery of moving reflections on ' + api, async (t) => {
    const rows = await withGpuPage(entry, (page) =>
      page.evaluate(async (api) => {
        const screen = await (globalThis as unknown as ScreenHost).openScreen(api, true)
        const rows = []
        try {
          for (let i = 0; i < 780; i++) {
            const tick = Math.min(i, 719)
            screen.draw(tick)
            rows.push(await screen.scanline(540, i === 0))
          }
          return rows
        } finally {
          screen.dispose()
        }
      }, api),
    )
    assert.equal(rows.length, 780)
    const patch = rows[0].plane!
    assert.equal(patch.length, 128)
    let giMax = 0
    for (const [i, b] of bounce.entries()) {
      giMax = Math.max(giMax, Math.abs(patch[i * 4 + 1] - b))
      assert.equal(patch[i * 4], levels[i])
    }
    assert(giMax < 1e-6, 'Exterior patch error ' + giMax)
    const max = [0, 0, 0, 0],
      delta = [0, 0, 0, 0],
      over = [0, 0, 0, 0]
    const previous = new Float64Array(ids.length * 4)
    let streak = 0,
      longest = 0,
      black = 0,
      relit = 0
    for (let tick = 0; tick < 720; tick++) {
      const { shift, shutter, reverse, gi, gain } = pose(tick)
      const expected = analytic(
        {
          shift,
          shutter,
          gi,
          levels: levels.map((_, k) => gain * levels[reverse ? k + 7 - 2 * (k % 8) : k]),
          bounce: bounce.map((x) => x * gain),
        },
        1920,
        1080,
        ids,
      )
      const actual = rows[tick].values
      assert.equal(actual.length, expected.length)
      let stale = false
      for (const [i, v] of actual.entries()) {
        assert(Number.isFinite(v) && v >= 0)
        const c = i % 4,
          r = v - expected[i]
        max[c] = Math.max(max[c], Math.abs(r))
        if (tick) delta[c] = Math.max(delta[c], Math.abs(r - previous[i]))
        previous[i] = r
        if (Math.abs(r) > Math.max(0.001, 0.002 * expected[i])) over[c]++
        if (expected[i] === 0 && v !== 0) stale = true
        if (gain === 0) black = Math.max(black, v)
        if (tick === 450 && c === 3) relit += v
      }
      streak = stale ? streak + 1 : 0
      longest = Math.max(longest, streak)
    }
    let variance = 0
    for (const [i, v] of rows[719].values.entries()) {
      let sum = 0
      for (let j = 720; j < 780; j++) sum += (rows[j].values[i] - v) ** 2
      variance = Math.max(variance, sum / 60)
    }
    t.diagnostic(
      JSON.stringify({
        api,
        giMax,
        max,
        delta,
        over,
        longest,
        black,
        relit,
        stationarySquaredDeviation: variance,
      }),
    )
    assert.deepEqual(over, [0, 0, 0, 0])
    assert.equal(longest, 0)
    assert.equal(black, 0)
    assert(relit > 0)
    assert.equal(variance, 0)
  })
