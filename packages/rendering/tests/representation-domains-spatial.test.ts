import assert from 'node:assert/strict'
import test from 'node:test'
import { statistics } from '../src/representation/domains'

function patch(
  id: string,
  x: number,
  width: number,
  lambda: (x: number, y: number) => number,
): statistics.Patch {
  return {
    id,
    x,
    y: 0,
    width,
    height: 64,
    values: Float64Array.from({ length: 64 * width }, (_, i) =>
      lambda(x + (i % width), Math.floor(i / width)),
    ),
  }
}
const tone = (x: number) => Math.cos((2 * Math.PI * 4 * x) / 64)
const ref = patch('whole', 0, 64, tone)
const split = [patch('west', 0, 30, tone), patch('east', 30, 34, tone)]
const tile = (id: string, parts?: statistics.Patch[]) =>
  statistics.estimate(
    { id, basis: 'terrain', band: 'pixel', direction: [0, -1, 0], measure: 'projected' },
    [{ weight: 1, coverage: 1 }],
    parts,
  )

test('P1-S | each seam-crossing product belongs to its first tile and all lags equal the direct integral', () => {
  const a = statistics.spatial([ref])
  const b = statistics.spatial(split)
  assert.deepEqual(statistics.compareSpatial(a, b), { correlationAbs: 0, powerRatio: 0, pass: true })
  assert.deepEqual(b.bands, a.bands)
  assert.equal(b.pairs.length, 8)
  for (const [i, p] of b.pairs.entries()) {
    assert.equal(p.count, (64 - p.dx) * (64 - p.dy))
    const [west, east] = p.owners
    assert.equal(west.count, 30 * (64 - p.dy))
    assert.equal(east.count, (34 - p.dx) * (64 - p.dy))
    assert.ok(Math.abs(west.product + east.product - p.product) < 1e-8)
    assert.equal(p.product, a.pairs[i].product)
  }
  assert.deepEqual(statistics.spatial([...split].reverse()), b)
  assert.throws(() => statistics.spatial([split[0]]))
  assert.throws(() => statistics.spatial([...split, ref]))
})

test('P1-S | centred 64² DFT detects octave, rotation, amplitude and spurious texture on flat fields', () => {
  const signal = (f: (x: number, y: number) => number) => statistics.spatial([patch('test', 0, 64, f)])
  const a = signal(tone),
    b = signal((_, y) => tone(y))
  assert.ok(Math.abs(a.variance - 0.5) < 1e-10)
  assert.ok(Math.abs(a.bands[8] - 0.5) < 1e-10)
  assert.ok(Math.abs(b.bands[10] - 0.5) < 1e-10)
  assert.ok(Math.abs(a.pairs[4].coefficient) < 0.05)
  assert.equal(a.pairs[5].coefficient, 1)
  const rotated = statistics.compareSpatial(a, b)
  assert.equal(rotated.pass, false)
  assert.ok(rotated.correlationAbs > 1)
  assert.ok(Math.abs(rotated.powerRatio! - 2) < 1e-10)
  const boosted = statistics.compareSpatial(
    a,
    signal((x) => 1.1 * tone(x)),
  )
  assert.equal(boosted.pass, false)
  assert.ok(Math.abs(boosted.powerRatio! - 0.21) < 1e-10)
  const white = signal(() => 0.1)
  assert.equal(white.variance, 0)
  assert.equal(statistics.compareSpatial(white, white).pass, true)
  assert.deepEqual(statistics.compareSpatial(white, a), {
    pass: false,
    powerRatio: null,
    correlationAbs: 1,
  })
  const stripes = signal((x) => x % 2),
    checker = signal((x, y) => (x + y) % 2)
  assert.equal(statistics.compareSpatial(stripes, checker).pass, false)
  let seed = 4083
  const noise = signal(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed >>> 31
  })
  assert.equal(statistics.compareSpatial(checker, noise).pass, false)
  assert.ok(Math.abs(noise.bands.reduce((s, v) => s + v) - noise.variance) < 1e-10)
})

test('P1-S | retain optional spatial evidence in the independent payload and never pool incompatible child windows', () => {
  const direct = tile('whole', [ref])
  assert.deepEqual(statistics.decode(statistics.encode(direct)), direct)
  const merged = statistics.combine('root', [tile('west'), tile('east')], split)
  assert.deepEqual(merged.spatial!.bands, direct.spatial!.bands)
  assert.equal(statistics.combine('parent', [direct, tile('neighbour')]).spatial, undefined)
  assert.throws(() => tile('unrelated', [ref]))
  assert.throws(() =>
    statistics.encode({ ...direct, spatial: { ...direct.spatial!, bands: Array(24).fill(0) } }),
  )
})
