import assert from 'node:assert/strict'
import test from 'node:test'
import { fogRows } from '../../../src/three/valley-fog'

test('Fog row mapping spans the raster and round-trips near both poles and the horizon', () => {
  for (const pitch of [-90, -70, -25, -10, 0, 10, 25, 70, 90]) {
    const angle = (pitch * Math.PI) / 180
    for (const radius of [10, 30, 258, 900]) {
      const [h, k, low, span] = fogRows(Math.sin(angle), Math.cos(angle) * 0.46, radius)
      assert.ok(span > 0 && Number.isFinite(span))
      let prev = -1
      for (let i = 0; i <= 100; i++) {
        const y = i / 100
        const delta = y - h
        const v = (delta / (1 + k * Math.abs(delta)) - low) / span
        assert.ok(v > prev && v >= 0 && v <= 1)
        const t = v * span + low
        const back = h + t / (1 - k * Math.abs(t))
        assert.ok(Math.abs(back - y) < 1e-12)
        prev = v
      }
    }
  }
})

test('Thin mist receives more rows at the horizon and an overhead view stays uniform', () => {
  const rows = (radius: number) => fogRows(0, 0.5, radius)
  assert.ok(rows(15)[3] < rows(258)[3])
  assert.equal(fogRows(1, 0, 15)[3], 1)
})
