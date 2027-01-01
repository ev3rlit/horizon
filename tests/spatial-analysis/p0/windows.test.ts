import assert from 'node:assert/strict'
import test from 'node:test'
import * as windows from '../../../packages/engine/src/observation/analysis/windows.js'

function ramp(shape: number[], boundary: windows.Layout['boundary'] = 'valid'): windows.Window {
  const n = shape.reduce((a, b) => a * b)
  const domain: windows.Box = [shape.map(() => 0), shape]
  return {
    grid: { shape, step: shape.map(() => 1), boundary },
    read: domain,
    owned: domain,
    values: Float64Array.from({ length: n }, (_, i) => i % shape[0]),
    validity: new Uint8Array(n).fill(1),
  }
}

test('A05 / 64² horizontal pairs / split at x=27 and move one mask across the join', () => {
  const owners: windows.Box[] = [
    [
      [0, 0],
      [27, 64],
    ],
    [
      [27, 0],
      [64, 64],
    ],
  ]
  for (const boundary of ['valid', 'repeat'] as const) {
    const grid = ramp([64, 64], boundary)
    for (const masked of [-1, 26, 27, 63]) {
      grid.validity.fill(1)
      if (masked >= 0) grid.validity[masked] = 0
      const observed = new Set<number>()
      const counts = [0, 0, 0, 0]
      for (const owner of owners) {
        const tile = windows.readWindow(grid, owner, [1, 0])
        const pairs = windows.pairs(tile, tile, [1, 0])
        for (let p = 0; p < pairs.count; p++) {
          const i = pairs.indices[p],
            x = i % 64
          assert.ok(!observed.has(i))
          observed.add(i)
          assert.equal(pairs.left[p], x)
          assert.equal(pairs.right[p], (x + 1) % 64)
          counts[x < 26 ? 0 : x === 26 ? 1 : x === 63 ? 3 : 2]++
        }
      }
      const expected = new Set<number>()
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < (boundary === 'valid' ? 63 : 64); x++) {
          const i = 64 * y + x,
            j = 64 * y + ((x + 1) % 64)
          if (i !== masked && j !== masked) expected.add(i)
        }
      assert.deepEqual(observed, expected)
      assert.equal(windows.pairs(grid, grid, [1, 0], { outsideRegion: false }).count, expected.size)
      if (masked === -1) {
        assert.deepEqual(counts, [1664, 64, 2304, boundary === 'valid' ? 0 : 64])
        assert.equal(observed.size, boundary === 'valid' ? 4032 : 4096)
      }
      console.log(
        JSON.stringify({
          case: 'A05',
          shape: grid.grid.shape,
          boundary,
          masked,
          reads: owners.map((box) => windows.readExtent(grid.grid, box, [1, 0])),
          counts,
          expected: expected.size,
          actual: observed.size,
        }),
      )
    }
  }
})

test('A05 / adjacent tiles / a missing halo is not a boundary', () => {
  const source = ramp([4, 3])
  const [first, second] = windows.tiles(source.owned, [3, 3])
  assert.deepEqual(second, [
    [3, 0],
    [4, 3],
  ])
  const cut = windows.readWindow(source, first)
  assert.throws(() => windows.pairs(cut, cut, [1, 0]), /missingHalo/)
  assert.equal(windows.pairs(cut, cut, [1, 0], { outsideRegion: false }).count, 6)
  assert.equal(windows.pairs(source, source, [1, 0], { region: first }).count, 9)
  assert.equal(windows.pairs(source, source, [1, 0], { region: first, outsideRegion: false }).count, 6)
  for (const [mode, expected] of [
    ['valid', 1],
    ['clamp', 0.5],
    ['repeat', -1],
  ] as const) {
    const grid = ramp([4, 3], mode)
    const tile = windows.readWindow(grid, first, [1, 0])
    const firstInterior = tile.read[0][0] === 0 ? 1 : 0
    const x = firstInterior - tile.read[0][0]
    assert.equal((tile.values[x + 1] - tile.values[x - 1]) / 2, expected)
  }
})

test('A05 / two aligned fields / zero lag, unequal mass and validity codes', () => {
  const a = ramp([4, 4]),
    b = ramp([4, 4])
  for (let i = 0; i < 16; i++) a.values[i] = b.values[i] = i % 2
  for (const sign of [1, -1]) {
    if (sign < 0) for (let i = 0; i < 16; i++) b.values[i] = 1 - b.values[i]
    const { left, right, count } = windows.pairs(a, b, [0, 0])
    const h = left.reduce((sum, x) => sum + x, 0) / count,
      w = right.reduce((sum, x) => sum + x, 0) / count
    assert.equal(h, 0.5)
    assert.equal(w, 0.5)
    assert.equal(left.reduce((s, x, i) => s + (x - h) * (right[i] - w), 0) / count, sign * 0.25)
  }
  const weights = Float64Array.from({ length: 16 }, (_, i) => i)
  a.validity.set([1, 0, 2, 3])
  a.values[2] = NaN
  const pair = windows.pairs({ ...a, weights }, { ...b, weights }, [0, 0])
  assert.deepEqual([pair.count, pair.excluded, pair.unknown, pair.pending], [12, 2, 1, 1])
  assert.equal(pair.weights[0], 4)
  assert.throws(
    () => windows.pairs({ ...a, weights }, { ...b, weights: weights.map((x) => x + 1) }, [0, 0]),
    /incompatible/,
  )
  weights[13] = -1
  assert.throws(() => windows.readWindow({ ...a, weights }, a.owned), /invalidGrid/)
})

test('A05 / 3-D cells / first-axis stride, physical offsets, irregular final blocks', () => {
  const a = ramp([3, 2, 2], 'repeat')
  for (let i = 0; i < 12; i++) a.values[i] = i
  const tiles = windows.tiles(a.owned, [2, 2, 1])
  assert.equal(tiles.length, 4)
  for (const owner of tiles) {
    const tile = windows.readWindow(a, owner, 1)
    const pairs = windows.pairs(tile, tile, [-1, 0, 1])
    for (let i = 0; i < pairs.count; i++) {
      const p = pairs.indices[i]
      assert.equal(pairs.left[i], p)
      assert.equal(pairs.right[i], ((p + 6) % 12) + (p % 3 === 0 ? 2 : -1))
    }
  }
  const grid = { ...a.grid, step: [0.1, 0.2, 1] }
  assert.deepEqual(windows.displacement(grid, [0.3, -0.4, 0]), [3, -2, 0])
  assert.throws(() => windows.displacement(grid, [0.15, 0, 0]), /incompatible/)
  assert.throws(() => windows.readWindow(a, a.owned, -1), /invalidGrid/)
  assert.throws(() => windows.tiles(a.owned, [0, 1, 1]), /invalidGrid/)
  assert.throws(() => windows.readWindow({ ...a, validity: new Uint8Array(1) }, a.owned), /invalidGrid/)
})
