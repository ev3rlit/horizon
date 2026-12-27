// Independent scalar reference for the two warped pebbles in materials/gravel.ts.
// The shader skips distant cells and updates two minima in place. Here we retain
// all 27 candidates, including ties, and sort by stored float32 distance.
type Point = {
  place: number[]
  size: number[]
  cell: number[]
  turn: number[][]
  width: number
  seed: number
}
const f = Math.fround
const zero = () => [0, 0, 0]
const shifts = [0x9e3779b9n, 0x7f4a7c15n, 0x94d049bbn]
const u32 = (x: bigint) => BigInt.asUintN(32, x)

// pcg3d, Jarzynski and Olano (2020). BigInt keeps the low word exact even
// when the product of two full uint32 values exceeds the JS integer range.
function jitterAt(cell: number[], seed: number) {
  const state = cell.map((x, axis) =>
    u32((BigInt(x) + BigInt(seed) * shifts[axis]) * 1664525n + 1013904223n),
  )
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 3; i++) state[i] = u32(state[i] + state[(i + 1) % 3] * state[(i + 2) % 3])
    if (!round) for (let i = 0; i < 3; i++) state[i] ^= state[i] >> 16n
  }
  return state.map((x) => Number(x >> 8n) / 2 ** 24)
}

function steps(ratio: number) {
  const lo = Math.floor(ratio)
  return Math.max(1, ratio - lo === 0.5 && lo % 2 === 0 ? lo : Math.round(ratio))
}

function dot(a: number[], b: number[]) {
  return a.reduce((sum, x, i) => f(sum + f(x * b[i])), 0)
}

export function referenceCells(point: Point, seed: 300 | 310, jitter = 0.85) {
  const spacing = f(seed === 300 ? 0.065 : 0.0208)
  const ratio = f(f(point.width) / spacing)
  const t = Math.min(1, Math.max(0, f(f(ratio - f(0.3)) / f(f(0.9) - f(0.3)))))
  const shown = f(1 - f(f(t * t) * f(3 - 2 * t)))
  const mean = f(0.0987)
  if (!shown)
    return {
      id: zero(),
      second: zero(),
      nearest: [...zero(), 8],
      next: [...zero(), 8],
      shown,
      edge: mean,
      gradient: zero(),
    }
  const size = point.size.map(f)
  const count = size.map((x) => steps(f(x / spacing)))
  const p = point.place.map((x, i) => f(f(f(x) * count[i]) / size[i]))
  const origin = p.map((x, i) => (Math.imul(point.cell[i], count[i]) + Math.floor(x)) | 0)
  const local = p.map((x) => f(x - Math.floor(x)))
  const candidates = Array.from({ length: 27 }, (_, index) => {
    const offset = [index % 3, Math.floor(index / 3) % 3, Math.floor(index / 9)].map((x) => x - 1)
    const id = origin.map((n, i) => (n + offset[i]) | 0)
    const random = jitterAt(id, seed + point.seed)
    const delta = local.map((x, i) => f(f(f(x - offset[i]) - 0.5) - f(f(random[i] - 0.5) * f(jitter))))
    const distance = Math.max(f(1e-5), f(Math.sqrt(dot(delta, delta))))
    // The centre (index 13) wins the first tie, then 14..26, then 0..12.
    return { id, vector: [...delta, distance], order: (index + 14) % 27 }
  })
  candidates.sort((a, b) => a.vector[3] - b.vector[3] || a.order - b.order)
  const [{ id, vector: nearest }, { id: second, vector: next }] = candidates
  const lead = f(0.5 * f(next[3] - nearest[3]))
  const edge = f(f(mean * f(1 - shown)) + f(lead * shown))
  const normal = zero().map((_, i) => f(f(next[i] / next[3]) - f(nearest[i] / nearest[3])))
  // Point.turn stores columns, not rows. Rotate the unit-vector difference before scaling.
  const gradient = zero().map((_, row) =>
    f(
      dot(
        point.turn.map((column) => f(column[row])),
        normal,
      ) * f((0.5 * shown) / spacing),
    ),
  )
  return { id, second, nearest, next, shown, edge, gradient }
}

// Positive float32 positions at exact ties, one per axis for each actual size.
// Bisection over float32 bit patterns located the change of nearest ID.
function tie(seed: 300 | 310, axis: number, place: number[]) {
  const spacing = f(seed === 300 ? 0.065 : 0.0208)
  const point: Point = {
    place,
    size: [spacing, spacing, spacing],
    cell: zero(),
    turn: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    width: 0.0001,
    seed: 0,
  }
  return { seed, axis, point }
}
export const gravelTies = [
  tie(300, 0, [0.05394023284316063, 0.008124999701976776, 0.008124999701976776]),
  tie(300, 1, [0.008124999701976776, 0.04232678562402725, 0.008124999701976776]),
  tie(300, 2, [0.008124999701976776, 0.02437499910593033, 0.017485136166214943]),
  tie(310, 0, [0.010806835256516933, 0.005200000014156103, 0.010400000028312206]),
  tie(310, 1, [0.018200000748038292, 0.026378681883215904, 0.0026000000070780516]),
  tie(310, 2, [0.0026000000070780516, 0.013000000268220901, 0.01979663595557213]),
]
