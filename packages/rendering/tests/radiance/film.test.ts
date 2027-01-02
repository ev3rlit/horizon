import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analytic, compare, reference, regions, type FilmInput } from '../../tools/radiance-film'

const planes: FilmInput = {
  levels: Array.from({ length: 32 }, (_, i) => i + 1),
  bounce: Array.from({ length: 32 }, (_, i) => (32 - i) / 8),
  shift: 0,
  shutter: 9,
  gi: true,
}
const flat = (v: number) => Array(32).fill(v)
const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('analytic integrates the whole parallel rectangle and keeps GI out of the mirror', () => {
  const scene = { ...planes, levels: flat(1), bounce: flat(2) }
  // Parallel rectangle form factor from the central receiver, half widths 4 and 2.
  const u = 4 / Math.sqrt(80),
    v = 2 / Math.sqrt(68)
  const diffuse = (u * Math.atan(2 / Math.sqrt(80)) + v * Math.atan(4 / Math.sqrt(68))) / Math.PI
  const [d, b, s, t] = analytic(scene, 1, 1)
  near(d, diffuse)
  near(b, 2 * diffuse)
  near(s, 0.25)
  near(t, 3 * diffuse + 0.25)
  const off = analytic({ ...scene, gi: false }, 1, 1)
  near(off[1], 0)
  near(off[3], diffuse + 0.25)
})

test('top-down native centres preserve half-open panel bounds and row direction', async () => {
  const ids = [9, 14, 34, 32, 47]
  const exact = analytic(planes, 8, 6, ids)
  const film = await reference(planes, 8, 6, 1306, 256, ids)
  for (const [i, expected] of [25, 0, 2, 0, 0].entries()) {
    near(exact[i * 4 + 2], 0.25 * expected)
    near(film[i * 4 + 2], 0.25 * expected)
  }
})

test('a moving opaque strip closes both diffuse paths and the exact mirror ray, then reopens', async () => {
  const levels = flat(0)
  levels[20] = 12
  const scene = { ...planes, levels, bounce: levels }
  const open = analytic(scene, 1, 1)
  const closed = { ...scene, shutter: 0.25 }
  assert.deepEqual(analytic(closed, 1, 1), new Float64Array(4))
  assert.deepEqual(await reference(closed, 1, 1, 1879, 256), new Float64Array(4))
  const half = analytic({ ...scene, shutter: 0 }, 1, 1)
  assert(half[0] > 0 && half[0] < open[0])
  near(half[0], half[1])
  near(half[2], 0)
  assert.deepEqual(analytic(scene, 1, 1), open)
  assert.deepEqual(analytic({ ...scene, levels: flat(0), gi: false }, 1, 1), new Float64Array(4))
})

test('offline seeds yield repeatable native subviews, independent noise and convergent plane estimates', async () => {
  const scene = { ...planes, shift: 0.17, shutter: -0.67 },
    w = 21,
    h = 13
  const exact = analytic(scene, w, h)
  const a = await reference(scene, w, h, 1306, 256)
  const b = await reference(scene, w, h, 1879, 256)
  const c = await reference(scene, w, h, 1306, 1024)
  assert.notDeepEqual(a, b)
  for (const film of [a, b, c]) {
    const metrics = compare(exact, film, w, h)
    near(metrics.specular.max, 0)
    near(metrics.maxPassError, 0)
    assert.equal(metrics.total.overTolerance, 0)
  }
  assert(compare(exact, c, w, h).total.max < compare(exact, a, w, h).total.max)
  const ids = [111, 5, 231, 6, 14]
  const sub = await reference(scene, w, h, 1306, 256, ids)
  assert.equal(compare(sub, a, w, h, ids).total.max, 0)
  assert.equal(compare(sub, sub, w, h, ids).total.max, 0)
  assert.equal(compare(analytic(scene, w, h, ids), exact, w, h, ids).total.max, 0)
})

test('comparison exposes a displaced reflection, component mismatch and dark-region leakage', () => {
  const exact = Float64Array.of(0, 0, 2, 2, 0, 0, 0, 0)
  const changed = Float32Array.of(0, 0, 0, 0, 1, 0, 2, 2)
  const diff = compare(exact, changed, 2, 1)
  assert.equal(diff.pixels, 2)
  assert.equal(diff.specular.centroidPixels, 1)
  assert.equal(diff.total.relativeEnergy, 0)
  assert.equal(diff.total.relativeL1, 2)
  assert.equal(diff.total.overTolerance, 2)
  assert.equal(diff.direct.relativeL1, null)
  assert.equal(diff.direct.max, 1)
  assert.equal(diff.maxPassError, 1)
})

test('invalid scene, sample schedule, selection or readback cannot become a clean comparison', async () => {
  assert.throws(() => analytic({ ...planes, levels: [] }, 1, 1))
  assert.throws(() => analytic({ ...planes, bounce: flat(-1) }, 1, 1))
  assert.throws(() => analytic({ ...planes, shutter: NaN }, 1, 1))
  assert.throws(() => analytic(planes, 2, 1, [1, 1]))
  assert.throws(() => analytic(planes, 3, 1, [3]))
  assert.throws(() => analytic(planes, 0, 1))
  await assert.rejects(reference(planes, 1, 1, 1306, 128))
  await assert.rejects(reference(planes, 1, 1, NaN, 256))
  const exact = analytic(planes, 1, 1)
  assert.throws(() => compare(exact, new Float32Array(3), 1, 1))
  assert.throws(() => compare(exact, Float32Array.of(0, NaN, 0, 0), 1, 1))
})

test('fixed masks expose one shadow leak even if the global mean passes', () => {
  const scene = { ...planes, shutter: 0 }
  const w = 80,
    h = 45,
    centre = 22 * w + 40
  const exact = analytic(scene, w, h),
    changed = exact.slice()
  changed[4 * centre + 2] = 0.1
  changed[4 * centre + 3] += 0.1
  assert(compare(exact, changed, w, h).total.relativeL1! < 0.05)
  const result = regions(scene, exact, changed, w, h)
  assert.equal(result.shadow?.specular.relativeL1, null)
  assert.equal(result.shadow?.specular.max, 0.1)
  assert.equal(result.reflection?.specular.max, 0)
  assert(result.edge?.pixels)
  assert.equal(result.wall!.pixels + result.shadow!.pixels + result.reflection!.pixels, w * h)
  const sparse = regions(scene, analytic(scene, w, h, [centre]), changed, w, h, [centre])
  assert.equal(sparse.shadow?.specular.max, 0.1)
  assert.equal(sparse.reflection, null)
})
