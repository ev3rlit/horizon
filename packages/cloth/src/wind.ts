import { field, type Flow } from 'everlight-engine/field'
import {
  cross,
  dot,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'
import { dynamics } from '@everlight/dynamics'
import type { Cloth } from './index.js'

function vec(v: Vector): Vec3 {
  vector(v)
  return [v[0], v[1], v[2]]
}
/** Input normal magnitude is area in m², direction is the oriented face normal. */
export function aerodynamics(wind: Vec3, normals: Vectors, velocity: Vectors, density = 1.225) {
  if (normals.length !== velocity.length) reject('cloth.count')
  if (!(density > 0 && Number.isFinite(density))) reject('cloth.positive')
  vector(wind)
  return normals.map((n, i) => {
    const u = unit(vector(n)),
      speed = dot(sub(wind, vector(velocity[i])), u)
    return dynamics.force(vec(mul(n, 0.5 * density * speed * Math.abs(speed))))
  })
}

/** Integrate normal pressure at the centroid of each moving triangle. Each
 * vertex receives one third of the force, preserving its moment about the origin. */
export function windLoads(c: Cloth, wind: Flow, at: { clock: string; time: number }, density = 1.225) {
  const { geometry: g, particles: p } = c
  const [x, y, z] = field.vector(...wind)
  if (
    x.unit !== 'm/s' ||
    x.space !== g.space ||
    !at.clock ||
    (x.clock !== undefined && x.clock !== at.clock) ||
    !Number.isFinite(at.time)
  )
    reject('cloth.wind')
  if (!g.corners.length || p.length !== g.positions.length) reject('cloth.mesh')
  const loads = p.map(() => [0, 0, 0])
  for (let j = 0; j < g.corners.length; j += 3) {
    const ids = g.corners.slice(j, j + 3)
    const [a, b, d] = ids.map((i) => p[i].position)
    const center = (key: 'position' | 'velocity') =>
      vec([0, 1, 2].map((k) => ids.reduce((sum, i) => sum + p[i][key][k], 0) / 3))
    const q = center('position')
    const air = vec([x, y, z].map((channel) => field.sample(channel, q, at.time)))
    const area = mul(cross(sub(b, a), sub(d, a)), 0.5)
    const [force] = aerodynamics(air, [area], [center('velocity')], density)
    for (const i of ids) for (let k = 0; k < 3; k++) loads[i][k] += force.value[k] / 3
  }
  return loads.map((v) => dynamics.force(vec(v)))
}
