import { Vector3 } from 'three'
import { cabin } from './cab'
import { defaults, layout, presets } from './parameters'
import type { V } from './forming'
import assert from 'node:assert/strict'
import test from 'node:test'

test('roof joints and glass borders meet with continuous surface normals over the editable range', (t) => {
  const step = 1e-5
  let worst = 0,
    gap = 0,
    count = 0
  const delta = (a: V, b: V) => new Vector3(...a).sub(new Vector3(...b))
  type Surface = (along: number, inset: number) => V
  function boundary(a: Surface, b: Surface) {
    for (let k = 1; k < 100; k++) {
      const u = k * 0.01
      const normal = (f: Surface) =>
        delta(f(u + step, 0), f(u - step, 0))
          .cross(delta(f(u, step), f(u, 0)))
          .normalize()
      const angle = (Math.acos(Math.min(1, Math.abs(normal(a).dot(normal(b))))) * 180) / Math.PI
      worst = Math.max(worst, angle)
      gap = Math.max(gap, delta(a(u, 0), b(u, 0)).length())
      count++
    }
  }
  for (const p of [
    ...presets.map((item) => item.values),
    { ...defaults, cabLength: 2010, rake: 50, roofRise: 675, bodyWidth: 1780, crown: 60 },
    { ...defaults, cabLength: 2480, rake: 30, roofRise: 515, bodyWidth: 2020, crown: 12 },
  ]) {
    const s = cabin(layout(p))
    for (const back of [false, true]) {
      boundary(
        (u, v) => s.screen(u, 1 - v, back),
        (u, v) => s.roofPoint(u, back ? 1 - v : v),
      )
    }
    boundary(
      (u, v) => s.side(s.roofPoint(1, u)[2], 1 - v),
      (u, v) => s.roofPoint(1 - v, u),
    )
  }
  t.diagnostic(JSON.stringify({ stations: count, maxGapMm: gap, maxNormalDegrees: worst }))
  assert.ok(gap < 0.001)
  assert.ok(worst < 0.1)
})
