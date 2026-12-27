import {
  reject,
  sameSource,
  vector,
  sub,
  add,
  mul,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import type { Feature } from './sweep.js'

/** A kinematic triangle surface over one complete tick. Both endpoints must share the same source and space. */
export type MeshCollider = Readonly<{
  key: string
  from: Geometry
  to?: Geometry
  friction?: number
  restitution?: number
}>
/** Positive surface clearance in the particle frame. Optional source topology enables self contacts and moving edge tests. */
export type MeshContacts = Readonly<{
  space: string
  thickness: number
  geometry?: Geometry
  panels?: readonly (readonly number[])[]
  self?: boolean
  friction?: number
  colliders?: readonly MeshCollider[]
}>
export type MeshPair = {
  key: string
  indices: number[]
  feature: Feature
  collider: string | null
  friction: number
  restitution: number
}
type Primitive = { kind: 'point' | 'edge' | 'face'; id: string; indices: number[]; owner?: MeshCollider }
type Box = Primitive & { lo: Vector; hi: Vector }
function material(mu = 0, e = 0) {
  if (!(mu >= 0) || !Number.isFinite(mu) || !(e >= 0 && e <= 1)) reject('dynamics.material')
}
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}
/** Compile explicit source indices once, interpolating kinematic endpoints over one substep. */
export function broadPhase(
  plan: MeshContacts,
  before: Vectors,
  step: number,
  steps: number,
  budget: number,
) {
  const { space, geometry, panels = [], thickness, self = false, colliders = [] } = plan
  if (
    typeof space !== 'string' ||
    !space ||
    typeof self !== 'boolean' ||
    !(thickness > 0) ||
    !Number.isFinite(thickness) ||
    !Number.isSafeInteger(budget) ||
    budget < 0
  )
    reject('dynamics.mesh')
  if (
    (self && !geometry) ||
    (geometry && (geometry.positions.length !== before.length || geometry.space !== space))
  )
    reject('dynamics.meshSource')
  material(plan.friction)
  const primitives: Primitive[] = [],
    neighbors = before.map((_, i) => new Set([i]))
  const start = [...before],
    fixed: Vector[] = []
  function insert(g?: Geometry, owner?: MeshCollider) {
    const base = owner ? start.length : 0,
      keys = g?.pointKeys ?? before.map((_, i) => String(i))
    const corners = g?.corners ?? [],
      faces = g?.faceKeys ?? []
    const boundary = new Set<string>()
    const id = (k: string, ...parts: string[]) => JSON.stringify([owner?.key ?? null, k, ...parts])
    function edge(i: number, j: number) {
      if (i === j) return
      if (!owner) {
        neighbors[i].add(j)
        neighbors[j].add(i)
      }
      if (keys[i] > keys[j]) [i, j] = [j, i]
      const key = id('e', keys[i], keys[j])
      if (boundary.has(key)) return
      boundary.add(key)
      primitives.push({ owner, kind: 'edge', id: key, indices: [i + base, j + base] })
    }
    const used = new Set(corners)
    for (let i = 0; i < keys.length; i++)
      if (!owner || used.has(i))
        primitives.push({ owner, kind: 'point', id: id('p', keys[i]), indices: [base + i] })
    for (let f = 0; f < faces.length; f++) {
      const [a, b, c] = corners.slice(f * 3, f * 3 + 3)
      primitives.push({
        owner,
        kind: 'face',
        id: id('f', faces[f]),
        indices: [a + base, b + base, c + base],
      })
      edge(a, b)
      edge(b, c)
      edge(c, a)
    }
    if (!owner) {
      for (const panel of panels) {
        if (panel.length < 2 || panel.some((i) => !Number.isSafeInteger(i) || !neighbors[i]))
          reject('dynamics.panel')
        panel.forEach((v, j) => edge(v, panel[(j + 1) % panel.length]))
      }
    } else {
      const to = owner.to ?? owner.from
      for (const [i, p] of owner.from.positions.entries()) {
        const delta = vector(sub(vector(to.positions[i]), vector(p)))
        start.push(add(p, mul(delta, step / steps)))
        fixed.push(add(p, mul(delta, (step + 1) / steps)))
      }
    }
  }
  insert(geometry)
  const seen = new Set<string>()
  for (const c of [...colliders].sort((a, b) => compare(a.key, b.key))) {
    if (
      typeof c.key !== 'string' ||
      !c.key ||
      seen.has(c.key) ||
      c.from.space !== space ||
      !c.from.faceKeys.length ||
      (c.to && c.to.space !== space)
    )
      reject('dynamics.collider')
    seen.add(c.key)
    if (c.to) sameSource(c.from, c.to)
    material(c.friction, c.restitution)
    insert(c.from, c)
  }
  const candidates = new Map<string, MeshPair>()
  function record(a: Box, b: Box) {
    if (
      !a.owner &&
      !b.owner &&
      (!self || a.indices.some((i) => b.indices.some((j) => neighbors[i].has(j))))
    )
      return
    if (a.kind === 'face' || (a.kind === 'edge' && a.id > b.id)) [a, b] = [b, a]
    const owner = a.owner ?? b.owner
    const key = JSON.stringify([a.id, b.id])
    if (candidates.has(key)) return
    if (candidates.size >= budget) reject('motion.stepBudget')
    candidates.set(key, {
      key,
      feature: a.kind === 'edge' ? 'edgeEdge' : 'vertexFace',
      indices: [...a.indices, ...b.indices],
      collider: owner?.key ?? null,
      friction: owner?.friction ?? plan.friction ?? 0,
      restitution: owner?.restitution ?? 0,
    })
  }
  function update(current: Vectors) {
    if (current.length !== before.length) reject('dynamics.meshSource')
    const end = [...current, ...fixed]
    const boxes = primitives.map((primitive): Box => {
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity]
      for (const i of primitive.indices)
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], start[i][k], end[i][k])
          hi[k] = Math.max(hi[k], start[i][k], end[i][k])
        }
      return { ...primitive, lo, hi }
    })
    // Sweep along the axis with greatest range of box centers. Keep separate
    // active sets to avoid comparing external triangles to other colliders.
    const ranges = [0, 1, 2].map((k) => {
      let min = Infinity,
        max = -Infinity
      for (const b of boxes) {
        const c = 0.5 * b.lo[k] + 0.5 * b.hi[k]
        min = Math.min(min, c)
        max = Math.max(max, c)
      }
      return max - min
    })
    const axis = ranges.indexOf(Math.max(...ranges))
    boxes.sort((a, b) => a.lo[axis] - b.lo[axis] || compare(a.id, b.id))
    const active = {
      point: [new Set<Box>(), new Set<Box>()],
      edge: [new Set<Box>(), new Set<Box>()],
      face: [new Set<Box>(), new Set<Box>()],
    }
    let visits = 0
    for (const box of boxes) {
      const others = active[box.kind === 'face' ? 'point' : box.kind === 'point' ? 'face' : 'edge']
      for (const k of box.owner ? [0] : self ? [0, 1] : [1])
        for (const other of others[k]) {
          if (++visits > 1_000_000) reject('motion.stepBudget')
          if (other.hi[axis] + thickness < box.lo[axis]) {
            others[k].delete(other)
            continue
          }
          if (box.lo.some((v, j) => v > other.hi[j] + thickness || box.hi[j] + thickness < other.lo[j]))
            continue
          record(box, other)
        }
      active[box.kind][box.owner ? 1 : 0].add(box)
    }
    return [...candidates.values()].sort((a, b) => compare(a.key, b.key))
  }
  return { start, fixed, update }
}
