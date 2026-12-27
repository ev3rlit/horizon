/** Simulation points, sewn panels and volumetric constraints. @module */
import { type MeshContacts, dynamics, type Particle, type Link, type Load } from '@everlight/dynamics'
import {
  add,
  cellVolume,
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
  type Cell,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import { transform, type Quat, type Vec3 } from 'everlight-engine/spatial'
import { aerodynamics, windLoads } from './wind.js'

import { edgeContacts, surfaceContacts, verifyCandidate } from './contact.js'
export type {
  EdgePair,
  EdgeCandidate,
  EdgeContact,
  CollisionHit,
  SurfacePair,
  SurfaceCandidate,
  SurfaceContact,
} from './contact.js'
import { simulate, restBasis, dihedral, type Rule, type ClothRule, type Hinge } from './project.js'
export type { ClothRule, Hinge } from './project.js'
type Pair = readonly [number, number]
export type Edge = Readonly<{ i: number; j: number; rest: number }>
export type ClothCollisions = Pick<MeshContacts, 'self' | 'friction' | 'colliders'> & { budget: number }
export type Cloth = Readonly<{
  geometry: Geometry
  panels: readonly (readonly number[])[]
  particles: readonly Particle[]
  thickness: number
}>
export type SoftBody = Readonly<{
  cells: readonly Cell[]
  rest: Vectors
  mass: number
  revision: number
  model?: 'linear' | 'corotated'
  modulus?: number
}>
function vec(v: Vector): Vec3 {
  vector(v)
  return [v[0], v[1], v[2]]
}
function positive(x: number) {
  if (!Number.isFinite(x) || x <= 0) reject('cloth.positive')
  return x
}
function indices(keys: readonly number[], count: number) {
  if (
    new Set(keys).size !== keys.length ||
    keys.some((k) => !Number.isInteger(k) || k < 0 || k >= count)
  )
    reject('cloth.index')
}
/** Create simulation particles from source points, keeping UV corners separate. */
function define(g: Geometry, panels: readonly (readonly number[])[], mass: number): Cloth {
  if (!panels.length) reject('cloth.panels')
  for (const panel of panels) {
    if (panel.length < 2) reject('cloth.panel')
    indices(panel, g.positions.length)
  }
  const inverseMass = dynamics.mass(mass / g.positions.length)
  const particles = g.positions.map((p): Particle => ({
    position: vec(p),
    inverseMass,
    velocity: [0, 0, 0],
  }))
  return { geometry: g, panels: panels.map((p) => [...p]), particles, thickness: 0.001 }
}
/** Fix selected particles at specified positions with zero velocity. */
function pin(anchors: readonly { index: number; position: Vec3 }[], c: Cloth): Cloth {
  indices(
    anchors.map((a) => a.index),
    c.particles.length,
  )
  const p = [...c.particles]
  for (const a of anchors)
    p[a.index] = { inverseMass: 0, position: vec(a.position), velocity: [0, 0, 0] }
  return { ...c, particles: p }
}
/** Create compliant distance links with positive rest lengths. */
function stretch(edges: readonly Edge[], compliance: number): Link[] {
  if (!Number.isFinite(compliance) || compliance < 0) reject('cloth.compliance')
  return edges.map(({ i, j, rest }) => {
    indices([i, j], Number.MAX_SAFE_INTEGER)
    return { i, j, rest: positive(rest), compliance }
  })
}
/** Constrain both diagonals of every four-point panel. */
function shear(cells: readonly Cell[], compliance: number, rest: Vectors) {
  return stretch(
    cells.flatMap((c) => {
      indices(c, rest.length)
      return [
        [c[0], c[2]],
        [c[1], c[3]],
      ].map(([i, j]) => ({ i, j, rest: Math.hypot(...sub(rest[i], rest[j])) }))
    }),
    compliance,
  )
}
/** Bind a signed dihedral constraint to two consistently wound faces sharing an edge. */
function bend(faces: readonly Pair[], compliance: number, g: Geometry): Hinge[] {
  if (!Number.isFinite(compliance) || compliance < 0) reject('cloth.compliance')
  return faces.map(([f, h]) => {
    geometry.triangle(g, f)
    geometry.triangle(g, h)
    const a = g.corners.slice(f * 3, f * 3 + 3),
      b = g.corners.slice(h * 3, h * 3 + 3)
    const i = a.findIndex((k) => !b.includes(k)),
      j = b.findIndex((k) => !a.includes(k))
    if (i < 0 || j < 0 || a[(i + 1) % 3] !== b[(j + 2) % 3] || a[(i + 2) % 3] !== b[(j + 1) % 3])
      reject('cloth.hinge')
    const vertices: Cell = [a[(i + 1) % 3], a[(i + 2) % 3], a[i], b[j]]
    indices(vertices, g.positions.length)
    return {
      kind: 'hinge',
      vertices,
      angle: dihedral(vertices.map((k) => g.positions[k])).value,
      compliance,
    }
  })
}
/** Join two disjoint panel boundaries using a bijective stitch map. */
function seam(
  sideA: readonly number[],
  sideB: readonly number[],
  map: readonly number[],
  compliance = 0,
): Link[] {
  if (
    !sideA.length ||
    sideA.length !== sideB.length ||
    map.length !== sideA.length ||
    !Number.isFinite(compliance) ||
    compliance < 0
  )
    reject('cloth.seam')
  indices([...sideA, ...sideB], Number.MAX_SAFE_INTEGER)
  indices(map, sideB.length)
  return sideA.map((i, k) => ({ i, j: sideB[map[k]], rest: 0, compliance }))
}
/** Set a positive contact distance. */
function thickness(length: number, c: Cloth): Cloth {
  return { ...c, thickness: positive(length) }
}
/** Detect nonadjacent particle pairs and reject excess candidates. */
function selfCollision(pairs: readonly Pair[], budget: number, c: Cloth) {
  if (!Number.isSafeInteger(budget) || budget < 0) reject('cloth.budget')
  const adjacent = new Set<string>(),
    key = (i: number, j: number) => Math.min(i, j) + '/' + Math.max(i, j)
  for (const panel of c.panels)
    panel.forEach((v, i) => adjacent.add(key(v, panel[(i + 1) % panel.length])))
  const candidates = new Map<string, Pair>()
  for (const pair of pairs) {
    indices(pair, c.particles.length)
    const [a, b] = pair,
      k = key(a, b)
    if (!adjacent.has(k)) candidates.set(k, [Math.min(a, b), Math.max(a, b)])
    if (candidates.size > budget) reject('cloth.budget')
  }
  return [...candidates.keys()].sort().flatMap((k) => {
    const [i, j] = candidates.get(k)!,
      r = sub(c.particles[i].position, c.particles[j].position),
      length = Math.hypot(...r)
    if (length >= c.thickness) return []
    const reference = sub(c.geometry.positions[i], c.geometry.positions[j])
    const normal =
      length > 1e-12 ? unit(r) : Math.hypot(...reference) > 1e-12 ? unit(reference) : [1, 0, 0]
    return [
      { kind: 'minimum' as const, minimum: c.thickness, i, j, depth: c.thickness - length, normal },
    ]
  })
}
/** Limit the distance from a point to a distinct pin. */
function tether(point: number, pin: number, max: number) {
  indices([point, pin], Number.MAX_SAFE_INTEGER)
  return { point, pin, max: positive(max), kind: 'maximum' as const }
}
/** Advance one 60 Hz tick with up to four substeps and eight projections per substep.
 * Optional self and kinematic mesh contacts use a shared per-substep candidate budget. */
function step(
  c: Cloth,
  loads: readonly Load<'N'>[],
  links: readonly ClothRule[],
  substeps = 1,
  iterations = 4,
  collisions?: ClothCollisions,
) {
  if (
    !Number.isInteger(substeps) ||
    substeps < 1 ||
    substeps > 4 ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 8
  )
    reject('motion.stepBudget')
  for (const rule of links)
    if ('kind' in rule && (rule.kind === 'surface' || rule.kind === 'edge')) verifyCandidate(rule, c)
  if (collisions && (!Number.isSafeInteger(collisions.budget) || collisions.budget < 0))
    reject('cloth.budget')
  const { points, lambda, contacts, meshHits, meshCandidates } = simulate(
    c.particles,
    loads,
    links,
    substeps,
    iterations,
    collisions
      ? {
          ...collisions,
          space: c.geometry.space,
          geometry: c.geometry,
          panels: c.panels,
          thickness: c.thickness,
        }
      : undefined,
  )
  return {
    cloth: { ...c, particles: points },
    surface: resurface(
      c.geometry,
      points.map((p) => p.position),
    ),
    lambda,
    contacts,
    meshHits,
    meshCandidates,
  }
}
/** Create a soft body from oriented tetrahedra and a positive mass. */
function defineBody(cells: readonly Cell[], rest: Vectors, mass: number): SoftBody {
  if (!cells.length) reject('cloth.empty')
  cells.forEach((c) => cellVolume(c, rest))
  return {
    cells: cells.map((c) => [...c]),
    rest: rest.map((v) => vector(v)),
    mass: positive(mass),
    revision: 1,
  }
}
/** Select linear springs along the cell edges or corotated strain per cell. Modulus is in pascals. */
function elasticity(model: 'linear' | 'corotated', modulus: number, b: SoftBody): SoftBody {
  if (model !== 'linear' && model !== 'corotated') reject('cloth.model')
  return { ...b, model, modulus: positive(modulus) }
}
/** Compare the total volume of noninverted cells with a positive target. */
function volume(target: number, b: SoftBody, state: Vectors = b.rest) {
  if (state.length !== b.rest.length) reject('cloth.count')
  const current = b.cells.reduce((s, c) => s + cellVolume(c, state), 0)
  return { target: positive(target), current, residual: current - target }
}
/** Distribute outward pressure loads across a closed oriented surface. */
function pressure(p: number, surface: Geometry) {
  if (!Number.isFinite(p) || p < 0 || !surface.faceKeys.length) reject('cloth.pressure')
  const directed = new Set<string>(),
    loads = surface.positions.map(() => [0, 0, 0])
  let volume = 0
  for (let f = 0; f < surface.faceKeys.length; f++) {
    const { a, b, c, u, v } = geometry.triangle(surface, f)
    const face = surface.corners.slice(f * 3, f * 3 + 3)
    if (surface.winding[f] < 0) face.reverse()
    const area = mul(cross(u, v), surface.winding[f] * 0.5)
    positive(Math.hypot(...area))
    volume += (surface.winding[f] * dot(a, cross(b, c))) / 6
    for (let k = 0; k < 3; k++) {
      const i = face[k],
        j = face[(k + 1) % 3],
        edge = i + '/' + j
      if (directed.has(edge)) reject('cloth.nonManifold')
      directed.add(edge)
      loads[i] = add(loads[i], mul(area, p / 3))
    }
  }
  for (const edge of directed)
    if (!directed.has(edge.split('/').reverse().join('/'))) reject('cloth.open')
  if (volume <= 0) reject('geometry.invertedCell')
  return loads.map((v) => dynamics.force(vec(v)))
}
/** Advance rest positions beyond a yield threshold and reject inverted results. */
function plasticity(threshold: number, creep: number, b: SoftBody, current: Vectors) {
  if (
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    !(creep >= 0 && creep <= 1) ||
    current.length !== b.rest.length
  )
    reject('cloth.plasticity')
  const rest = b.rest.map((p, i) => {
    const d = sub(vector(current[i]), p),
      l = Math.hypot(...d)
    return l > threshold ? add(p, mul(d, (creep * (l - threshold)) / l)) : p
  })
  for (const c of b.cells) cellVolume(c, rest)
  return { ...b, rest, revision: b.revision + 1 }
}
/** Request topology changes for bonds meeting the strain threshold. */
function fracture(
  threshold: number,
  bonds: readonly { a: number; b: number; strain: number }[],
  body: SoftBody,
) {
  positive(threshold)
  for (const { a, b, strain } of bonds) {
    indices([a, b], body.rest.length)
    if (!Number.isFinite(strain)) reject('cloth.strain')
  }
  return {
    kind: 'topologyRequest' as const,
    revision: body.revision,
    breaks: bonds.filter((e) => e.strain >= threshold),
  }
}
/** Fit a proper rotation and translation to each noncollinear point cluster. */
function shapeMatching(clusters: readonly (readonly number[])[], rest: Geometry, current: Geometry) {
  sameSource(rest, current)
  return clusters.map((ids) => {
    indices(ids, rest.positions.length)
    if (ids.length < 3) reject('cloth.degenerate')
    function center(g: Geometry) {
      const p = mul(
        ids.reduce((s, k) => add(s, g.positions[k]), [0, 0, 0]),
        1 / ids.length,
      )
      const points = ids.map((k) => sub(g.positions[k], p))
      const axis = points.find((v) => Math.hypot(...v) > 1e-12)
      if (!axis || !points.some((v) => Math.hypot(...cross(v, axis)) > 1e-12)) reject('cloth.degenerate')
      return { p, points }
    }
    const a = center(rest),
      b = center(current)
    // Quaternion least-squares form. Jacobi rotations keep the eigenbasis orthonormal.
    const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = [0, 1, 2].map((i) =>
      [0, 1, 2].map((j) => a.points.reduce((s, v, k) => s + v[i] * b.points[k][j], 0)),
    )
    const m = [
      [xx - yy - zz, xy + yx, zx + xz, yz - zy],
      [xy + yx, yy - xx - zz, yz + zy, zx - xz],
      [zx + xz, yz + zy, zz - xx - yy, xy - yx],
      [yz - zy, zx - xz, xy - yx, xx + yy + zz],
    ]
    const q = m.map((row, i) => row.map((_, j) => Number(i === j)))
    for (let step = 0; step < 32; step++) {
      let p = 0,
        r = 1
      for (let i = 0; i < 4; i++)
        for (let j = i + 1; j < 4; j++)
          if (Math.abs(m[i][j]) > Math.abs(m[p][r])) {
            p = i
            r = j
          }
      if (Math.abs(m[p][r]) < 1e-14) break
      const angle = 0.5 * Math.atan2(2 * m[p][r], m[r][r] - m[p][p]),
        c = Math.cos(angle),
        s = Math.sin(angle)
      function rotate(row: number[]) {
        const x = row[p],
          y = row[r]
        row[p] = c * x - s * y
        row[r] = s * x + c * y
      }
      for (const row of m) rotate(row)
      for (const row of q) rotate(row)
      for (let j = 0; j < 4; j++) {
        const x = m[p][j],
          y = m[r][j]
        m[p][j] = c * x - s * y
        m[r][j] = s * x + c * y
      }
    }
    const axis = m.map((_, i) => i).reduce((i, j) => (m[i][i] > m[j][j] ? i : j))
    const rotation = transform.rotation(q.map((row) => row[axis]) as unknown as Quat)
    return ids.map((index, i) => ({
      index,
      goal: add(b.p, transform.applyVector(rotation, vec(a.points[i]))),
    }))
  })
}
/** Author panel constraints and advance cloth particles. */
export const cloth = {
  define,
  pin,
  stretch,
  shear,
  bend,
  seam,
  thickness,
  selfCollision,
  surfaceContacts,
  edgeContacts,
  aerodynamics,
  windLoads,
  tether,
  step,
}
/** Evolve tetrahedra with nodal loads, the chosen elastic material and signed volume constraints. */
function advance(
  body: SoftBody,
  particles: readonly Particle[],
  loads: readonly Load<'N'>[],
  settings: { bulk: number; substeps?: number; iterations?: number },
) {
  const bulk = positive(settings.bulk),
    modulus = positive(body.modulus ?? 0)
  if (body.rest.length !== particles.length) reject('cloth.count')
  const rules: Rule[] = [],
    initial = particles.map((p) => p.position),
    edges = new Set<string>()
  for (const cell of body.cells) {
    const target = cellVolume(cell, body.rest)
    cellVolume(cell, initial)
    if (body.model === 'corotated') {
      rules.push({
        kind: 'corotated',
        vertices: cell,
        basis: restBasis(cell, body.rest),
        compliance: 1 / (modulus * target),
      })
    } else
      for (let a = 0; a < 4; a++)
        for (let b = 0; b < a; b++) {
          const i = Math.min(cell[a], cell[b]),
            j = Math.max(cell[a], cell[b]),
            key = i + '/' + j
          if (edges.has(key)) continue
          edges.add(key)
          const rest = Math.hypot(...sub(body.rest[i], body.rest[j]))
          rules.push({ i, j, rest, compliance: (rest * rest) / (modulus * target) })
        }
    rules.push({ kind: 'volume', vertices: cell, target, compliance: target / bulk })
  }
  const result = simulate(particles, loads, rules, settings.substeps ?? 1, settings.iterations ?? 4)
  const current = result.points.map((p) => p.position)
  const residuals = body.cells.map((c) => cellVolume(c, current) - cellVolume(c, body.rest))
  return { ...result, residuals }
}
/** Validate volumetric cells and compute elastic goals. */
export const softBody = {
  advance,
  define: defineBody,
  elasticity,
  volume,
  pressure,
  plasticity,
  fracture,
  shapeMatching,
}
