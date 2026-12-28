import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { sequence } from './planting'
import { directory, neighbourhood } from './horizon'
import { extent } from './land'
import { fromSurvey, toSurvey, grade, mapStretch, maxShift, valley, lift } from './watershed'

test('two shears preserve area and keep the common footprint conservative on both sides of each valley', () => {
  const random = sequence(392)
  const delta = 0.0005
  for (let i = 0; i < 12000; i++) {
    const u = i % 10 === 0 ? valley : 65536 * (random() - 0.5)
    const v = i % 13 === 0 ? -valley : 65536 * (random() - 0.5)
    const { x, z } = fromSurvey(u, v)
    const source = toSurvey(x, z)
    assert.ok(Math.abs(source.u - u) < 1e-8 && Math.abs(source.v - v) < 1e-8)
    assert.ok(Math.max(Math.abs(x - u), Math.abs(z - v)) <= maxShift)
    if (Math.max(Math.abs(u), Math.abs(v)) <= valley) {
      assert.equal(x, u)
      assert.equal(z, v)
      assert.equal(lift(x, z), 0)
    }
    const a = fromSurvey(u + delta, v),
      b = fromSurvey(u, v + delta)
    const det = ((a.x - x) * (b.z - z) - (a.z - z) * (b.x - x)) / (delta * delta)
    assert.ok(Math.abs(det - 1) < 0.000001)
    const span = 32 * random()
    const px = x + (random() < 0.5 ? -span : span),
      pz = z + (random() < 0.5 ? -span : span)
    const { u: s, v: t } = toSurvey(px, pz)
    assert.ok(Math.max(Math.abs(s - u), Math.abs(t - v)) <= span * mapStretch)
    assert.ok(Math.abs(lift(px, pz) - lift(x, z)) <= grade * span)
  }
})

test('absolute roots in a warped cell match an exhaustive search at either side of chart seams', () => {
  const random = sequence(574)
  const trees = new Float32Array(4 * 900)
  for (let j = 0; j < trees.length; j += 4) {
    trees[j] = j < 400 ? (j % 8 === 0 ? -1023.99 : 1023.99) : extent * (random() - 0.5)
    trees[j + 1] = j < 400 ? 1024 - 130 * random() : extent * (random() - 0.5)
    trees[j + 2] = j + 1
  }
  const rows = directory(trees)
  for (const a of [-11, -3, 0, 1, 8])
    for (const b of [-3, 0, 10]) {
      const { x, z } = fromSurvey(1024 + a * extent, 1024 + b * extent)
      const picked: number[] = [],
        expected: number[] = []
      neighbourhood(rows, x, z, 96, (wx, wz, id) => picked.push(id, wx, wz))
      for (let i = 0; i < trees.length; i += 4) {
        for (let tx = a; tx <= a + 1; tx++)
          for (let tz = b; tz <= b + 1; tz++) {
            const p = fromSurvey(trees[i] + tx * extent, trees[i + 1] + tz * extent)
            const px = Math.fround(p.x),
              pz = Math.fround(p.z)
            if (Math.abs(px - x) <= 96 && Math.abs(pz - z) <= 96) expected.push(i + 1, px, pz)
          }
      }
      assert.ok(expected.length > 60)
      const canonical = (list: number[]) =>
        Array.from({ length: list.length / 3 }, (_, i) => list.slice(3 * i, 3 * i + 3)).sort(
          ([x], [y]) => x - y,
        )
      assert.deepEqual(canonical(picked), canonical(expected))
    }
})
