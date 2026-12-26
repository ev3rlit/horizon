/** Reflection computed the slow way, with nothing in common with the shaders but the formulas. */
export type V3 = readonly [number, number, number]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
export const unit = (a: V3): V3 => {
  const l = Math.hypot(...a)
  return [a[0] / l, a[1] / l, a[2] / l]
}
/** View direction in the plane of x and y around the normal +y. */
export const viewAt = (nv: number): V3 => [Math.sqrt(1 - nv * nv), nv, 0]

const smithLambda = (c: number, alpha: number) =>
  (Math.sqrt(1 + (alpha * alpha * (1 - c * c)) / (c * c)) - 1) / 2
/** The two parts of the reflected share f0 a + b, by a fine sum over the half vectors. */
export function reflectance(nv: number, roughness: number, steps = 400): readonly [number, number] {
  const alpha = roughness * roughness
  const v = viewAt(nv)
  let [a, b] = [0, 0]
  for (let i = 0; i < steps; i++) {
    const x = (i + 0.5) / steps
    const c = Math.sqrt((1 - x) / (1 + (alpha * alpha - 1) * x))
    const s = Math.sqrt(1 - c * c)
    for (let j = 0; j < steps; j++) {
      const phi = (2 * Math.PI * (j + 0.5)) / steps
      const h: V3 = [s * Math.cos(phi), c, s * Math.sin(phi)]
      const vh = dot(v, h)
      const nl = 2 * vh * c - nv
      if (vh <= 0 || nl <= 0) continue
      const weight =
        vh / (c * nv) / (1 + smithLambda(nv, alpha) + smithLambda(nl, alpha)) / (steps * steps)
      const edge = (1 - vh) ** 5
      a += weight * (1 - edge)
      b += weight * edge
    }
  }
  return [a, b]
}

export type Material = Readonly<{ albedo: V3; roughness: number; metallic: number }>
/** A light of luminance 1: whether a ray from the surface meets it. */
export type Shape = (l: V3) => boolean

/** Light that a surface with the normal +y reflects from a shape towards the view, one value per
 * colour. The facets decide the rays, so that small highlights are met. */
export function reflected(material: Material, nv: number, shape: Shape, steps = 300): V3 {
  const { albedo, metallic } = material
  const roughness = Math.max(material.roughness, 0.045)
  const alpha = roughness * roughness
  const v = viewAt(nv)
  const [a, b] = reflectance(nv, roughness, 200)
  let [body, edge, diffuse] = [0, 0, 0]
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < steps; j++) {
      const x = (i + 0.5) / steps
      const phi = (2 * Math.PI * (j + 0.5)) / steps
      const spin = (s: number, c: number): V3 => [s * Math.cos(phi), c, s * Math.sin(phi)]
      if (shape(spin(Math.sqrt(x), Math.sqrt(1 - x)))) diffuse += 1 / (steps * steps)

      const c = Math.sqrt((1 - x) / (1 + (alpha * alpha - 1) * x))
      const h = spin(Math.sqrt(1 - c * c), c)
      const vh = dot(v, h)
      const l = add([-v[0], -v[1], -v[2]], h, 2 * vh)
      if (vh <= 0 || l[1] <= 0 || !shape(l)) continue
      const masked = 1 / (1 + smithLambda(nv, alpha) + smithLambda(l[1], alpha))
      const weight = ((vh / (c * nv)) * masked) / (steps * steps)
      body += weight * (1 - (1 - vh) ** 5)
      edge += weight * (1 - vh) ** 5
    }
  return albedo.map((value) => {
    const f0 = 0.04 * (1 - metallic) + value * metallic
    const gain = 1 + f0 * (1 / (a + b) - 1)
    const rest = value * (1 - metallic) * (1 - (f0 * a + b) * gain)
    return rest * diffuse + (f0 * body + edge) * gain
  }) as unknown as V3
}

/** A rectangle whose centre is relative to the surface; x and y are half its edges. */
export const rectangle = (center: V3, x: V3, y: V3): Shape => {
  const n: V3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]
  return (l) => {
    const t = dot(center, n) / dot(l, n)
    if (!(t > 0)) return false
    const p = add([l[0] * t, l[1] * t, l[2] * t], center, -1)
    return Math.abs(dot(p, x)) <= dot(x, x) && Math.abs(dot(p, y)) <= dot(y, y)
  }
}
export const sphere = (center: V3, radius: number): Shape => {
  const edge = Math.sqrt(dot(center, center) - radius * radius)
  return (l) => dot(center, l) >= edge
}
