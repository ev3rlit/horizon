import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distance, grid, sampleAt, survey } from './basin'
import { duration, flight, frameTime, views } from './route'
import { inspectPlot, pick } from './probe'
import { pack } from './packing'
import { policy } from './forest'
const land = survey()

test('Copperbend | animation ticks cannot reverse the initial draw or double-count a delayed callback', () => {
  const first = frameTime(0, 951)
  assert.deepEqual(first, { now: 951, dt: 0 })
  const early = frameTime(first.now, 946)
  assert.deepEqual(early, first)
  assert.deepEqual(frameTime(early.now, 963), { now: 963, dt: 0.012 })
  assert.equal(frameTime(963, 1200).dt, 0.12)
})

test('Copperbend | the warped survey is invertible, trees stand on the rendered diagonal', () => {
  for (let i = 0; i < grid.side; i++) {
    assert.ok(Math.abs(sampleAt(distance(i)) - i) < 1e-9)
    if (i > 0) assert.ok(distance(i) > distance(i - 1))
  }
  assert.equal(
    land.population,
    land.fields.stand.cohortSizes.reduce((n, v) => n + v, 0),
  )
  assert.ok(land.population >= 500000 && land.population < land.fields.capacity)
  let count = 0
  for (const patch of land.patches) {
    const words = pack(patch)
    assert.equal(words.length, patch.trees.length / 2)
    for (let i = 0; i < words.length; i += 2) {
      const x = ((words[i] & 131071) - 65536) / 16
      const y = ((words[i] >>> 17) & 16383) / 16
      const s = ((words[i + 1] & 131071) - 65536) / 16 + grid.center
      const h = ((words[i + 1] >>> 17) & 127) / 4
      assert.ok(y > 0 && h > 0 && h < 32)
      assert.ok(Math.abs(land.height(x, s) - (y + 0.38)) < 0.31)
      assert.ok(Math.abs(x - patch.trees[2 * i]) <= 1 / 32)
      assert.ok(Math.abs(s - patch.trees[2 * i + 2]) <= 1 / 32)
      assert.ok(Math.abs(h - (patch.trees[2 * i + 3] % 32)) <= 0.125)
      count++
    }
  }
  assert.equal(count, land.population)
})

test('Copperbend | projected footprint changes at native 4K and preserves a close fallback', () => {
  const a = policy(1080, 0.91),
    b = policy(2160, 0.91)
  assert.equal(a.at(0), 'boughs')
  assert.equal(a.at(800), 'crowns')
  assert.equal(a.at(5000), 'moments')
  assert.equal(b.at(5000), 'crowns')
  assert.ok(a.distant < b.distant && a.local < b.local)
  assert.equal(a.at(a.local - 1e-5), 'boughs')
  assert.equal(a.at(a.local), 'crowns')
})
test('Copperbend | a continuous ridge reveal stays above ground and is seekable', () => {
  assert.deepEqual(flight(0), views[2])
  let prior = flight(0)
  for (let i = 1; i <= 900; i++) {
    const p = flight(i / 60)
    assert.ok(p.y > land.height(p.x, p.s) + 2)
    assert.ok(Math.hypot(p.x - prior.x, p.y - prior.y, p.s - prior.s) < 1)
    assert.ok(p.s > prior.s)
    prior = p
  }
  assert.deepEqual(prior, flight(duration + 1))
  assert.deepEqual(flight(-1), views[2])
})
test('Copperbend | canopy support, a vertical grid, and area statistics answer distinct questions', () => {
  const selected = pick(land, views[0], 0.42, 0.68, 1)
  assert.ok(selected)
  const full = inspectPlot(selected, 1)
  const thin = inspectPlot(selected, 0.25)
  const clear = inspectPlot(selected, 0)
  assert.ok(full.trees > thin.trees && thin.trees > clear.trees)
  assert.ok(full.transmission < thin.transmission && thin.transmission < 1)
  assert.equal(clear.transmission, 1)
  assert.deepEqual(full, inspectPlot(selected, 1))
  assert.equal(pick(land, { ...views[0], pitch: 1.4 }, 0.5, 0.5, 1), undefined)
})
