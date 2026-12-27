type Point = { column: number; row: number; albedo: number; friction: number }
const reference = Array.from({ length: 80 }, (_, i) => ({
  column: i % 10,
  row: Math.floor(i / 10),
  albedo: 1,
  friction: i % 10 >= 5 && i % 10 <= 8 && i < 70 ? 0.47 : 0.84,
}))
/** Every sample is evaluated from coordinates, never inferred from the edited material. */
export function inspect(run: (p: Point) => Point) {
  let error = 0,
    changed = 0
  for (const point of reference) {
    const output = run({ ...point })
    const exposed = point.column >= 5 && point.column <= 8 && point.row < 7
    const expected = exposed ? 0.46 : 1
    if (output.albedo !== expected || output.friction !== point.friction) error++
    if (output.albedo !== point.albedo) changed++
  }
  return { error, changed }
}
