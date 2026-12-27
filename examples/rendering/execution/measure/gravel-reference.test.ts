import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cells, random } from '../../../../packages/rendering/tests/material-reference'
import { gravelTies, referenceCells } from './gravel-reference'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) <= 1e-5, actual + ' vs ' + expected)
}
function adjacent(value: number, step: -1 | 1) {
  const position = new Float32Array([value])
  new Uint32Array(position.buffer)[0] += step
  return position[0]
}

test('Each gravel seed has an exact stored tie on all three axes; one ULP swaps the IDs', () => {
  // Expected IDs in minus, tie and plus order. A tie can favour either neighbour.
  const expected = [
    [
      [0, 0, -1],
      [0, 0, -1],
      [1, 0, -1],
    ],
    [
      [0, 0, -1],
      [0, 1, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, -1],
      [0, 0, -1],
      [-1, 0, 0],
    ],
    [
      [0, -1, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    [
      [0, 0, 0],
      [1, 1, 0],
      [1, 1, 0],
    ],
    [
      [0, 0, 0],
      [0, 0, 0],
      [-1, 0, 1],
    ],
  ]
  for (const [index, { seed, axis, point }] of gravelTies.entries()) {
    const sample = (step: -1 | 0 | 1) => {
      const place = [...point.place]
      if (step) place[axis] = adjacent(place[axis], step)
      return referenceCells({ ...point, place }, seed)
    }
    const [minus, tie, plus] = [sample(-1), sample(0), sample(1)]
    assert.deepEqual([minus.id, tie.id, plus.id], expected[index])
    assert.equal(tie.nearest[3], tie.next[3])
    assert.equal(tie.edge, 0)
    assert.ok(minus.edge > 0 && plus.edge > 0)
    assert.deepEqual(minus.second, plus.id)
    assert.deepEqual(plus.second, minus.id)
    assert.deepEqual(tie.second, String(tie.id) === String(minus.id) ? plus.id : minus.id)
  }
})

test('A zero-jitter cell boundary favours the centre; the 16 off-boundary probes retain their distances', () => {
  for (const { seed, axis, point } of gravelTies) {
    const s = point.size[0]
    const place = point.size.map((v, i) => (i === axis ? v : v / 2))
    for (const step of [-1, 0, 1] as const) {
      const q = place.slice()
      q[axis] = step ? adjacent(s, step) : s
      const r = referenceCells({ ...point, place: q }, seed, 0)
      const centre = [0, 0, 0],
        next = [0, 0, 0]
      next[axis] = 1
      assert.deepEqual([r.id, r.second], step < 0 ? [centre, next] : [next, centre])
      assert.equal(r.edge === 0, step === 0)
    }
    if (axis !== 0) continue
    for (let i = 0; i < 16; i++) {
      const x = ((i % 4) * 2 - 3) / 8,
        y = i & 4 ? 1 / 16 : -1 / 16,
        z = i & 8 ? 1 / 32 : -1 / 32
      const r = referenceCells({ ...point, place: [x, y, z].map((t) => (t + 0.5) * s) }, seed, 0)
      const a = Math.hypot(x, y, z),
        b = Math.hypot(x - Math.sign(x), y, z)
      near(r.nearest[3], a)
      near(r.next[3], b)
      near(r.edge, (b - a) / 2)
      for (const [k, t] of [x, y, z].entries())
        near(r.gradient[k] * s, ((k ? t : x - Math.sign(x)) / b - t / a) / 2)
    }
  }
})

test('The 27-cell lookup agrees with the independent 125-cell double reference and rotates columns', () => {
  const point = {
    place: [0.123, -0.321, 0.42],
    seed: 17,
    turn: [
      [0, 1, 0],
      [-1, 0, 0],
      [0, 0, 1],
    ],
    cell: [-1, 3, 1],
    size: [1, 1, 1],
    width: 0.00001,
  }
  for (const seed of [300, 310] as const) {
    const steps = seed === 300 ? 15 : 48
    const p = point.cell.map((n, i) => steps * n + Math.fround(Math.fround(point.place[i]) * steps))
    const expected = cells(p, seed + point.seed, 0.85)
    const r = referenceCells(point, seed)
    near(r.nearest[3], expected.distance)
    near(r.edge, expected.edge)
    const vectors = [r.id, r.second].map((id, j) => {
      const shifts = random(id, seed + point.seed)
      const delta = p.map((x, i) => x - id[i] - 0.5 - 0.85 * (shifts[i] - 0.5))
      const v = j ? r.next : r.nearest
      delta.forEach((x, i) => near(v[i], x))
      near(v[3], Math.hypot(...delta))
      return delta.map((x) => x / Math.hypot(...delta))
    })
    const [x, y, z] = vectors[1].map(
      (v, i) => (v - vectors[0][i]) / (2 * (seed === 300 ? 0.065 : 0.0208)),
    )
    ;[-y, x, z].forEach((v, i) => near(r.gradient[i], v))
    const hidden = referenceCells({ ...point, width: 1 }, seed)
    assert.deepEqual(
      [hidden.shown, hidden.nearest, hidden.next, hidden.gradient],
      [0, [0, 0, 0, 8], [0, 0, 0, 8], [0, 0, 0]],
    )
    near(hidden.edge, 0.0987)
    const faded = referenceCells({ ...point, width: 0.6 * (seed === 300 ? 0.065 : 0.0208) }, seed)
    near(faded.shown, 0.5)
    near(faded.edge, (r.edge + 0.0987) * 0.5)
  }
})
