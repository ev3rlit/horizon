// s and p admittances for a single dielectric film on a possibly absorbing half-space.
// Branch with positive imaginary part attenuates light travelling into the substrate.
type C = readonly [number, number]
const sum = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]]
const product = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const power = (a: C) => a[0] * a[0] + a[1] * a[1]
const quotient = (a: C, b: C): C => {
  const d = power(b)
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]
}
function amplitude(incoming: number, outgoing: C) {
  return quotient([incoming - outgoing[0], -outgoing[1]], [incoming + outgoing[0], outgoing[1]])
}

export function boundaryReflectance(
  a: number,
  b: number,
  k: number,
  cosine: number,
  wavelengthNm: number,
  film?: Readonly<{ ior: number; thicknessNm: number }>,
) {
  const parallel2 = a * a * (1 - cosine * cosine)
  if (!k && parallel2 >= b * b) return 1
  if ((!film || !film.thicknessNm) && b === a && !k) return 0
  if (cosine === 0) return 1
  const n2: C = [b * b - k * k, 2 * b * k]
  const x = n2[0] - parallel2,
    mag = Math.hypot(x, n2[1])
  const perpendicular: C = [Math.sqrt(Math.max(0, (mag + x) / 2)), Math.sqrt(Math.max(0, (mag - x) / 2))]
  function polarized(incoming: number, substrate: C, p: boolean) {
    if (!film?.thicknessNm) return power(amplitude(incoming, substrate))
    const m = film.ior
    if (parallel2 >= m * m) return 1
    const z = Math.sqrt(m * m - parallel2)
    const middle = p ? (m * m) / z : z
    const r = (incoming - middle) / (incoming + middle)
    const phase = (4 * Math.PI * z * film.thicknessNm) / wavelengthNm
    const t = product(amplitude(middle, substrate), [Math.cos(phase), Math.sin(phase)])
    return power(sum([r, 0], t)) / power(sum([1, 0], product([r, 0], t)))
  }
  return Math.min(
    1,
    (polarized(a * cosine, perpendicular, false) +
      polarized(a / cosine, quotient(n2, perpendicular), true)) /
      2,
  )
}
