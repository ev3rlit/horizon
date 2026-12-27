import {
  add,
  cross,
  dot,
  geometry,
  mul,
  reject,
  resurface,
  sameSource,
  sub,
  unit,
  vector,
  type Anchor,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'

export type Graph = Readonly<Record<string, readonly string[]>>
export type Grid = Readonly<{
  origin: Vector
  step: Vector
  size: readonly [number, number, number]
  offsets: Vectors
}>
export type Cage = Readonly<{ rest: Geometry; current: Geometry }>
export type SurfaceBind = Readonly<{ rest: Geometry; anchors: readonly Anchor[]; geometry: Geometry }>
function compatible(a: Geometry, b: Geometry) {
  if (a.space !== b.space || a.stage !== b.stage) reject('animation.stage')
}
function smoothPoints(adjacency: Graph, passes: number, g: Geometry, pins: readonly string[] = []) {
  if (!Number.isSafeInteger(passes) || passes < 0 || passes > 10000) reject('deform.passes')
  const indices = new Map(g.pointKeys.map((k, i) => [k, i])),
    fixed = new Set(pins)
  if (pins.some((k) => !indices.has(k))) reject('deform.pin')
  let p = g.positions
  for (let i = 0; i < passes; i++)
    p = p.map((v, j) => {
      const key = g.pointKeys[j],
        neighbors = Object.hasOwn(adjacency, key) ? adjacency[key] : undefined
      if (!neighbors || !neighbors.length || fixed.has(key)) return v
      const total = neighbors.reduce(
        (s, k) => {
          const id = indices.get(k)
          if (id === undefined) reject('deform.neighbor', k)
          return add(s, p[id])
        },
        [0, 0, 0],
      )
      return mul(add(total, v), 1 / (neighbors.length + 1))
    })
  return p
}
/** Average neighbors synchronously while preserving pinned points. */
function smooth(adjacency: Graph, passes: number, g: Geometry, pins: readonly string[] = []) {
  return resurface(g, smoothPoints(adjacency, passes, g, pins))
}
/** Repeat smoothing until the displacement tolerance or pass limit is reached. */
function relax(
  pins: readonly string[],
  metric: { adjacency: Graph; passes: number; tolerance: number },
  g: Geometry,
) {
  if (
    !Number.isInteger(metric.passes) ||
    metric.passes <= 0 ||
    metric.passes > 10000 ||
    !Number.isFinite(metric.tolerance) ||
    metric.tolerance < 0
  )
    reject('deform.passes')
  let result = g,
    residual = Infinity,
    iterations = 0
  for (; iterations < metric.passes && residual > metric.tolerance; iterations++) {
    const next = smooth(metric.adjacency, 1, result, pins)
    residual = next.positions.reduce(
      (s, p, i) => Math.max(s, Math.hypot(...sub(p, result.positions[i]))),
      0,
    )
    result = next
  }
  return Object.freeze({ ...result, residual, iterations, converged: residual <= metric.tolerance })
}
/** Move points onto the nearest triangle with a normal offset. */
function shrinkwrap(target: Geometry, offset: number, g: Geometry) {
  compatible(target, g)
  if (!target.faceKeys.length || !Number.isFinite(offset)) reject('deform.target')
  const positions = g.positions.map((p) => {
    let distance = Infinity,
      nearest: Vector | undefined
    for (let i = 0; i < target.faceKeys.length; i++) {
      const { a, b, c, u, v } = geometry.triangle(target, i)
      const n = mul(unit(cross(u, v)), target.winding[i])
      const projected = sub(p, mul(n, dot(sub(p, a), n)))
      const vertices = [a, b, c]
      let interior = true
      function consider(q: Vector) {
        const d = Math.hypot(...sub(p, q))
        if (d < distance) {
          nearest = add(q, mul(n, offset))
          distance = d
        }
      }
      for (let j = 0; j < 3; j++) {
        const start = vertices[j],
          edge = sub(vertices[(j + 1) % 3], start)
        if (dot(cross(edge, sub(projected, start)), n) * target.winding[i] < 0) interior = false
        const t = Math.max(0, Math.min(1, dot(edge, sub(p, start)) / dot(edge, edge)))
        consider(add(start, mul(edge, t)))
      }
      if (interior) consider(projected)
    }
    return nearest!
  })
  return resurface(g, positions)
}
/** Interpolate offsets inside a regular grid without extrapolation. */
function lattice(grid: Grid, basis: 'trilinear', g: Geometry) {
  const { size, offsets } = grid,
    step = vector(grid.step),
    origin = vector(grid.origin)
  if (
    basis !== 'trilinear' ||
    size.length !== 3 ||
    size.some((n) => !Number.isSafeInteger(n) || n < 2) ||
    step.some((d) => d <= 0) ||
    offsets.length !== size[0] * size[1] * size[2]
  )
    reject('deform.grid')
  return resurface(
    g,
    g.positions.map((p, i) => {
      const x = sub(p, origin).map((v, d) => v / step[d])
      if (x.some((v, d) => v < 0 || v > size[d] - 1)) reject('deform.outside', i)
      const base = x.map((v, d) => Math.min(size[d] - 2, Math.floor(v)))
      let result = p
      for (let j = 0; j < 8; j++) {
        let weight = 1
        const [a, b, c] = base.map((v, d) => {
          const flag = (j >> d) & 1,
            t = x[d] - v
          weight *= flag ? t : 1 - t
          return v + flag
        })
        result = add(result, mul(vector(offsets[a + size[0] * (b + size[1] * c)]), weight))
      }
      return result
    }),
  )
}
function signedVolume(g: Geometry) {
  const edges = new Set<string>()
  let volume = 0
  if (!g.faceKeys.length) reject('deform.open')
  for (let i = 0; i < g.faceKeys.length; i++) {
    const { a, b, c } = geometry.triangle(g, i)
    const ids = g.corners.slice(i * 3, i * 3 + 3)
    if (g.winding[i] < 0) ids.reverse()
    for (let j = 0; j < 3; j++) {
      const edge = ids[j] + '/' + ids[(j + 1) % 3]
      if (edges.has(edge)) reject('deform.nonManifold')
      edges.add(edge)
    }
    volume += (dot(a, cross(b, c)) * g.winding[i]) / 6
  }
  for (const e of edges) if (!edges.has(e.split('/').reverse().join('/'))) reject('deform.open')
  if (!Number.isFinite(volume) || volume <= 0) reject('deform.volume')
  return volume
}
/** Rescale a closed oriented surface about its centroid to match a positive volume. */
function preserveVolume(region: 'all', reference: number, g: Geometry) {
  if (region !== 'all' || !Number.isFinite(reference) || reference <= 0) reject('deform.volume')
  const amount = Math.cbrt(reference / signedVolume(g))
  const center = mul(
    g.positions.reduce<number[]>((s, p) => add(s, p), [0, 0, 0]),
    1 / g.positions.length,
  )
  const result = resurface(
    g,
    g.positions.map((p) => add(center, mul(sub(p, center), amount))),
  )
  return Object.freeze({ ...result, volumeResidual: signedVolume(result) - reference })
}
/** Transfer positions through convex coordinates on a matching closed cage. */
function cage({ rest, current }: Cage, coords: Vectors, g: Geometry) {
  compatible(rest, g)
  compatible(current, g)
  sameSource(rest, current)
  signedVolume(rest)
  signedVolume(current)
  if (coords.length !== g.positions.length) reject('deform.count')
  return resurface(
    g,
    coords.map((row, i) => {
      const weights = vector(row, rest.positions.length)
      if (weights.some((w) => w < 0) || Math.abs(weights.reduce((s, v) => s + v, 0) - 1) > 1e-9)
        reject('deform.coordinates')
      const at = (positions: Vectors) =>
        weights.reduce((s, v, j) => add(s, mul(positions[j], v)), [0, 0, 0])
      if (Math.hypot(...sub(at(rest.positions), g.positions[i])) > 1e-8) reject('deform.rest')
      return at(current.positions)
    }),
  )
}
/** Arc length along the local X axis with a transported normal on a polyline. */
function spline(path: Vectors, frame: Vector, g: Geometry) {
  if (path.length < 2) reject('deform.path')
  const lengths = [0],
    normals: Vector[] = [],
    binormals: Vector[] = []
  let normal = unit(vector(frame))
  for (let j = 1; j < path.length; j++) {
    const segment = sub(vector(path[j]), vector(path[j - 1])),
      axis = unit(segment)
    lengths.push(lengths[j - 1] + Math.hypot(...segment))
    const b = unit(cross(axis, normal))
    normal = unit(cross(b, axis))
    normals.push(normal)
    binormals.push(b)
  }
  return resurface(
    g,
    g.positions.map(([x, y, z]) => {
      const j = lengths.findIndex((v, i) => i > 0 && x <= v)
      if (x < 0 || j < 1) reject('deform.outside')
      const t = (x - lengths[j - 1]) / (lengths[j] - lengths[j - 1])
      return add(
        add(mul(path[j - 1], 1 - t), mul(path[j], t)),
        add(mul(normals[j - 1], y), mul(binormals[j - 1], z)),
      )
    }),
  )
}
/** Add motion between corresponding surface anchors at rest and in the current frame. */
function wrap(source: Geometry, bind: SurfaceBind, g: Geometry) {
  compatible(g, source)
  sameSource(bind.geometry, g)
  sameSource(bind.rest, source)
  if (bind.anchors.length !== g.positions.length) reject('deform.count')
  return resurface(
    g,
    g.positions.map((p, i) => {
      const a = bind.anchors[i]
      return add(p, sub(geometry.follow(a, source).position, geometry.follow(a, bind.rest).position))
    }),
  )
}
/** Restore rest detail by transporting local frames between smoothed neighborhoods. */
function deltaMush(rest: Geometry, adjacency: Graph, passes: number, g: Geometry) {
  sameSource(rest, g)
  compatible(rest, g)
  const base = smoothPoints(adjacency, passes, rest),
    now = smoothPoints(adjacency, passes, g)
  const indices = new Map(g.pointKeys.map((k, i) => [k, i]))
  return resurface(
    g,
    g.pointKeys.map((key, i) => {
      const local = sub(rest.positions[i], base[i])
      if (Math.hypot(...local) < 1e-12) return now[i]
      const neighbors = adjacency[key].map((k) => indices.get(k)!)
      const edge = (p: Vectors, k: number) => sub(p[k], p[i])
      const a = neighbors[0],
        b = neighbors.find((k) => Math.hypot(...cross(edge(base, a), edge(base, k))) > 1e-12)
      if (b === undefined) reject('deform.frame', key)
      function basis(p: Vectors) {
        const x = unit(edge(p, a)),
          z = unit(cross(x, edge(p, b!)))
        return [x, cross(z, x), z]
      }
      const axes = basis(now)
      return basis(base).reduce((s, v, j) => add(s, mul(axes[j], dot(v, local))), now[i])
    }),
  )
}
/** Warp surfaces using explicit topology and correspondence requirements. */
export const surface = {
  smooth,
  relax,
  shrinkwrap,
  lattice,
  cage,
  spline,
  wrap,
  deltaMush,
  preserveVolume,
}
