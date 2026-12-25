import * as T from 'three/webgpu'
import { hash, noise } from '../../../packages/engine/src/field-noise'
import { mix, smooth } from '../../../packages/engine/src/time'

// Successive cooling fronts produce roughly hexagonal, slightly
// divergent prisms. Columns share a tilt and fracture spacing across
// the outcrop. No repeating decorative wall or freestanding cylinders.
export function organPipes(seed: number) {
  const p: number[] = [],
    t: number[] = [],
    grain: number[] = []
  function prism(
    x: number,
    z: number,
    r: number,
    base: number,
    top: number,
    lean: number,
    slant: number,
    tag: number,
  ) {
    const random = (j: number) => hash(tag, j, seed)
    const sides = 5 + Math.floor(2.35 * random(9)),
      stop = sides * 2
    const edges = Array.from({ length: sides }, (_, j) => {
      const angle = ((j + 0.23 * random(j + 8)) * 2 * Math.PI) / sides + random(42)
      const length = r * (0.91 + 0.2 * random(j + 46))
      return [Math.cos(angle) * length, Math.sin(angle) * length]
    })
    const h = top - base
    const count = Math.min(17, Math.max(3, Math.ceil(h / (r * 3.6))))
    const rows: Array<[number, number]> = [[0, 1.31]]
    for (let k = 1; k < count; k++) {
      const u = (k + 0.38 * random(k + 99)) / count
      if (random(k + 71) > 0.62)
        rows.push([u - (r * 0.055) / h, 0.92], [u, 0.81], [u + (r * 0.058) / h, 0.967])
      else rows.push([u, 1])
    }
    rows.push([1 - (r * 0.15) / h, 0.948], [1, 0.82])
    const color = 0.65 + random(28) * 0.66
    const cap = random(82) - 0.5
    const start = p.length / 3
    for (const [i, [f, scale]] of rows.entries()) {
      const bend = h * f * (0.76 + f * 0.24)
      const a = x + lean * bend
      const b = z + slant * bend
      const fragment = 0.94 + 0.12 * random(332 + i)
      for (let j = 0; j < stop; j++) {
        const edge = Math.floor(j / 2)
        const corner = edges[edge]
        const neighbour = edges[(edge + (j % 2 === 0 ? -1 : 1) + sides) % sides]
        const facetScale = fragment * scale * (0.98 + 0.069 * random(350 + i * stop + j))
        const u = mix(corner[0], neighbour[0], 0.067) * facetScale
        const v = mix(corner[1], neighbour[1], 0.067) * facetScale
        const y = base + f * h + u * cap + 0.22 * v
        p.push(a + u, y, b + v)
        grain.push(color * (0.81 + scale * 0.16) * (0.4 + 0.6 * smooth(0.78, 0.98, scale)))
        if (i) {
          const s = start + (i - 1) * stop
          const k = s + j,
            l = s + ((j + 1) % stop)
          t.push(k, k + stop, l, l, k + stop, l + stop)
        }
      }
    }
    const ring = p.length / 3 - stop
    for (let j = 1; j < stop - 1; j++) t.push(ring, ring + j + 1, ring + j)
  }
  // x,z at both ends, maximum exposure, radius, layers, valley side.
  const banks = [
    [31, -29, 58, -75, 25, 1.22, 6, 1],
    [78, -97, 108, -180, 51, 1.75, 6, 1],
    [-62, -30, -101, -87, 41, 1.36, 5, -1],
    [-124, -201, -105, -315, 58, 2.19, 4, -1],
    [-152, -330, -104, -457, 33, 2.2, 4, -1],
    [137, -214, 178, -324, 82, 2.25, 6, 1],
    [-102, -68, -82, -85, 19, 0.85, 3, -1],
  ]
  let serial = 0
  for (const [a, b, c, d, H, r, layers, side] of banks) {
    const count = Math.ceil(Math.hypot(c - a, d - b) / (r * 1.52))
    const angle = Math.atan2(d - b, c - a)
    const dx = -Math.sin(angle) * side,
      dz = Math.cos(angle) * side
    for (let i = 0; i < count; i++)
      for (let j = 0; j < layers; j++) {
        const u = (i + 0.47 * (j % 2)) / count
        const fx = mix(a, c, u),
          fz = mix(b, d, u)
        const drift = (noise(fx * 0.057, fz * 0.067, seed + 561) - 0.48) * r * 5.9
        const offset = j * 1.19 * r + drift
        const x = fx + offset * dx,
          z = fz + offset * dz
        const pattern = 0.46 + 0.89 * noise(x * 0.049, z * 0.052, seed + 101)
        const talus = smooth(0, 0.23, u) * smooth(1, 0.76, u)
        const lift = 0.13 + (0.81 * (j + 1)) / layers
        const top = H * pattern * lift * (0.38 + 0.62 * talus) + r * (hash(i, j, seed) - 0.5) * 4.9
        const lean = side * (0.12 + 0.38 * (noise(fx * 0.036, fz * 0.027, seed + 73) - 0.52))
        const slant = (noise(fx * 0.023, fz * 0.022, seed + 615) - 0.53) * 0.38
        prism(
          x,
          z,
          r * (0.94 + 0.28 * hash(i, j, seed + 17)),
          -11,
          Math.max(0.18, top),
          lean,
          slant,
          serial++,
        )
      }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  geometry.setAttribute('joint', new T.Float32BufferAttribute(grain, 1))
  geometry.setIndex(t)
  geometry.computeVertexNormals()
  return geometry
}
