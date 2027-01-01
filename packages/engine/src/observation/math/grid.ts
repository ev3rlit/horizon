/** One borrowed, row-major plane. Mask 1 means measured. Other states must be decoded by the supplier. */
export type Point2 = readonly [number, number]
export type Box = readonly [Point2, Point2]
export type Boundary = 'valid' | 'clamp' | 'repeat'
export type Grid = Readonly<{
  width: number
  height: number
  values: ArrayLike<number>
  mask?: ArrayLike<number>
  weight?: ArrayLike<number>
  spacing?: Point2
}>
export function validate(g: Grid) {
  const n = g.width * g.height
  if (
    !Number.isSafeInteger(n) ||
    n > 0x7fffffff ||
    ![g.width, g.height].every((x) => Number.isInteger(x) && x > 0) ||
    g.values.length !== n ||
    (g.mask && g.mask.length !== n) ||
    (g.weight && g.weight.length !== n) ||
    (g.spacing && (g.spacing.length !== 2 || !g.spacing.every((x) => Number.isFinite(x) && x > 0)))
  )
    throw RangeError('grid.shape')
  for (let i = 0; i < n; i++) {
    const m = g.mask ? g.mask[i] : 1,
      w = g.weight ? g.weight[i] : 1
    if (m !== 0 && m !== 1) throw RangeError('grid.mask')
    if (!Number.isFinite(w) || w < 0) throw RangeError('grid.weight')
    if (m && w && !Number.isFinite(g.values[i])) throw RangeError('grid.value')
  }
  return n
}
export const weightAt = (g: Grid, i: number) =>
  i < 0 || i >= g.values.length || g.mask?.[i] === 0 ? 0 : (g.weight?.[i] ?? 1)
export function bounds(
  g: Grid,
  box: Box = [
    [0, 0],
    [g.width, g.height],
  ],
): Box {
  const [[x, y], [u, v]] = box
  if (
    ![x, y, u, v].every(Number.isSafeInteger) ||
    x < 0 ||
    x > u ||
    y < 0 ||
    y > v ||
    u > g.width ||
    v > g.height
  )
    throw RangeError('grid.box')
  return box
}
export function aligned(a: Grid, b: Grid) {
  validate(a)
  if (a === b) return
  validate(b)
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    [0, 1].some((i) => (a.spacing?.[i] ?? 1) !== (b.spacing?.[i] ?? 1))
  )
    throw RangeError('grid.alignment')
}
export function address(p: number, n: number, edge: Boundary) {
  if (p >= 0 && p < n) return p
  switch (edge) {
    case 'repeat':
      return ((p % n) + n) % n
    case 'clamp':
      return p < 0 ? 0 : n - 1
    case 'valid':
      return -1
    default:
      throw RangeError('grid.edge')
  }
}
export function indexAt(g: Grid, x: number, y: number, edge: Boundary) {
  const i = address(x, g.width, edge),
    j = address(y, g.height, edge)
  return i < 0 || j < 0 ? -1 : i + j * g.width
}
export function select(g: Grid, box: Box, condition?: Grid): Grid {
  if (condition) aligned(g, condition)
  else validate(g)
  const [[x, y], [u, v]] = bounds(g, box)
  const mask = new Uint8Array(g.values.length)
  for (let j = y; j < v; j++)
    for (let i = x; i < u; i++) {
      const k = j * g.width + i
      if (weightAt(g, k) && (!condition || (weightAt(condition, k) && condition.values[k]))) mask[k] = 1
    }
  return { ...g, mask }
}
