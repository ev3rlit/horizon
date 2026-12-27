import assert from 'node:assert/strict'
import test from 'node:test'
import { combinedAudit, loadRide, examinePlanes, compareScreens, timeline } from './combined-check.mjs'

test('the same view crosses every scale with all four feature areas active on both APIs', () => {
  const data = combinedAudit()
  for (const api of ['webgpu', 'webgl2']) {
    assert.deepEqual(
      data[api].down.moves.map((m) => m.seq),
      [12, 24, 36],
    )
    assert.deepEqual(
      data[api].up.moves.map((m) => m.seq),
      [30, 60, 90],
    )
    assert.equal(data[api].down.valid + data[api].up.valid, 144)
  }
  assert.deepEqual(data.screens.down.hist, [8246841, 47486, 73])
  assert.deepEqual(data.screens.up.hist, [16391851, 196380, 507, 39, 18, 5])
})

test('a colour match cannot hide lost history, a shifted ray or an unrelated submission', () => {
  const s = loadRide('webgpu').down
  const r = s.data.rows[24]
  for (const edit of [
    (x) => (x.flags[0] = 0),
    (x) => (x.flags[4] += 0.001),
    (x) => (x.points[1].depth *= 0.99),
    (x) => (x.points[2].depth *= 0.99),
    (x) => (x.peak = 0),
  ]) {
    const copy = structuredClone(r)
    edit(copy.capture)
    assert.throws(() => examinePlanes(copy), assert.AssertionError)
  }
  s.data.rows[0].timing.submissions = [2]
  assert.throws(() => timeline(s, 'webgpu', 'down'), assert.AssertionError)
})

test('compare like-sized frames and check each p99 independently', () => {
  const a = loadRide('webgl2').down.data.rows
  const b = structuredClone(a)
  b[0].inner = [214, 120]
  assert.throws(() => compareScreens(a, b), assert.AssertionError)
  b[0].inner = a[0].inner
  const bytes = Buffer.from(b[0].capture.rgb, 'base64')
  for (let i = 0; i < 1728; i++) bytes[i] ^= 2
  b[0].capture.rgb = bytes.toString('base64')
  assert.equal(compareScreens(a, b).worst99, 0)
  bytes[1728] ^= 2
  b[0].capture.rgb = bytes.toString('base64')
  assert.throws(() => compareScreens(a, b), /RGB p99 of frame 0/)
})
