export type Triple = readonly [number, number, number]

/** Normalize in two steps so neither subnormal nor huge coordinates
 * can silently turn a finite direction into a non-unit axis. */
export function normalized3(source: Triple): Triple | undefined {
  const scale = Math.max(...source.map(Math.abs))
  if (!scale) return undefined
  const x = source[0] / scale,
    y = source[1] / scale,
    z = source[2] / scale
  const length = Math.hypot(x, y, z)
  return [x / length, y / length, z / length]
}
