import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bruteForce, offset } from '../../../packages/reference/src/intersect'
import { at, sub, cross, unit, dot, type Vec } from '../../../packages/reference/src/math'
import type { Triangle } from '../../../packages/reference/src/scene'
import { relief } from '../polar-relay/relief'
import { laySnow, deck, press, offset as texel, Steps, trails } from '../polar-relay/snow'

// This independent reference includes the four half-texel clamped borders.
// Choose non-square pixels and non-power-of-two sizes to cross block edges.
test('snow traversal agrees with a triangulated height field including raking and shadow rays', () => {
  const grid = { columns: 35, rows: 19, x: -0.281, d: 2.86, width: 0.56, length: 0.209 }
  const { columns, rows, width, length, x, d } = grid
  let state = 154
  const rand = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  const field = Uint8Array.from({ length: 2 * columns * rows }, (_, i) =>
    i & 1 ? rand() * 255 : 22 + rand() * 38 + (i % columns < 3 ? 33 : 0),
  )
  const hits = relief(field, 412, grid)
  function point(i: number, j: number): Vec {
    const a = Math.max(0, Math.min(columns - 1, i))
    const b = Math.max(0, Math.min(rows - 1, j))
    return [
      x + (Math.max(0, Math.min(columns, i + 0.5)) * width) / columns,
      field[2 * (a + b * columns)] / 1000,
      -d - (Math.max(0, Math.min(rows, j + 0.5)) * length) / rows,
    ]
  }
  const faces: Triangle[] = []
  const add = (a: Vec, b: Vec, c: Vec) =>
    faces.push({
      id: 412 + faces.length,
      a,
      b,
      c,
      light: -1,
      material: 0,
      normal: unit(cross(sub(b, a), sub(c, a))),
    })
  for (let j = -1; j < rows; j++)
    for (let i = -1; i < columns; i++) {
      const a = point(i, j),
        b = point(i + 1, j),
        c = point(i + 1, j + 1),
        q = point(i, j + 1)
      add(a, b, c)
      add(a, c, q)
    }
  const tracer = bruteForce(faces)
  let contacts = 0
  for (let i = 0; i < 3600; i++) {
    const from: Vec = [
      x + width * (1.6 * rand() - 0.3),
      0.008 + 0.15 * rand(),
      -d - length * (1.6 * rand() - 0.3),
    ]
    const to: Vec = [x + width * rand(), 0.011 + 0.083 * rand(), -d - length * rand()]
    const ray = {
      origin: from,
      direction:
        i % 9 === 0
          ? ([0, -1, 0] as Vec)
          : i % 9 === 1
            ? ([1, 0, 0] as Vec)
            : i % 9 === 2
              ? ([0, 0, -1] as Vec)
              : unit(sub(to, from)),
    }
    const l = i % 5 === 0 ? 0.2 * rand() : 0,
      h = i % 4 === 0 ? 0.25 * rand() : Infinity
    const expected = tracer.closest(ray, h, l)
    const got = hits(ray, h, l)
    assert.equal(Boolean(got), !!expected, JSON.stringify({ ray, h, l, got, expected }))
    if (!got || !expected) continue
    contacts++
    assert.ok(Math.abs(got.t - expected.t) < 1e-10)
    assert.ok(dot(got.face.normal, expected.face.normal) > 1 - 1e-11)
    assert.ok(got.pressure >= 0 && got.pressure <= 1)
    assert.equal(hits(ray, got.t, l), null, 'the upper endpoint is open')
    const n = got.face.normal
    const p = offset(at(ray, got.t), n)
    assert.equal(hits({ origin: p, direction: n }, 1e-7), null, 'snow must not self-shadow')
  }
  assert.ok(contacts > 900)
})

test('boot pressure lowers the heel and toe, raises a rim, then saturates inside one patch', () => {
  const snow = laySnow(),
    original = snow.slice()
  const footprint = { x: -2.18, d: 4.39, side: 1, angle: 0 }
  const patch = press(snow, footprint)!
  const index = (delta: number) => texel(footprint.x, footprint.d + delta)
  for (const at of [index(0.066), index(-0.098)]) {
    assert.ok(snow[at] < original[at])
    assert.ok(snow[at + 1] > original[at + 1])
  }
  let raised = 0,
    lowered = 0
  for (let i = 0; i < snow.length; i += 2) {
    if (snow[i] === original[i] && snow[i + 1] === original[i + 1]) continue
    const x = (i >> 1) % deck.columns,
      z = Math.floor((i >> 1) / deck.columns)
    assert.ok(x >= patch.left && x < patch.left + patch.width)
    assert.ok(z >= patch.top && z < patch.top + patch.height)
    if (snow[i] > original[i]) raised++
    if (snow[i] < original[i]) lowered++
  }
  assert.ok(raised > 30 && lowered > 100)
  const pressure = snow[index(0.066) + 1]
  for (let i = 0; i < 100; i++) press(snow, footprint)
  assert.ok(snow[index(0.066)] >= 2 && snow[index(0.066) + 1] >= pressure)
  assert.equal(press(snow, { ...footprint, x: deck.x - 0.0001 }), undefined)
  assert.equal(press(snow, { ...footprint, d: NaN }), undefined)
  const clipped = press(snow, { ...footprint, x: deck.x, d: deck.d })
  assert.equal(clipped?.left, 0)
  assert.equal(clipped?.top, 0)
  assert.equal(texel(deck.x + deck.width + 0.001, deck.d), -1)
  const before = snow.slice()
  assert.equal(press(snow, footprint, 0), undefined)
  assert.deepEqual(before, snow)
  assert.equal(trails(snow).length, 109)
})

test('walking is distance based and does not bridge a break in the trail', () => {
  const steps = new Steps()
  const walk = (n: number) => {
    steps.reset()
    const marks: number[] = []
    for (let i = 0; i <= n; i++)
      steps.move(-1, 2 + (6.1 * i) / n, (s) => marks.push(s.side, Math.round(1000 * s.d)))
    return marks
  }
  const line = walk(1)
  assert.equal(line.length, 20)
  assert.deepEqual(walk(247), line)
  assert.equal(line[0], 1)
  assert.equal(line[2], -1)
  steps.move(-101, 2, () => assert.fail('off the deck'))
  let count = 0
  steps.move(-1, 11, () => count++)
  assert.equal(count, 1)
})
