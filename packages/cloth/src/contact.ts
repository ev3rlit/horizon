import { dynamics } from '@everlight/dynamics'
import { add, dot, mul, reject, type Cell, type Vector, type Vectors } from 'everlight-engine/geometry'
import type { Cloth } from './index.js'

export type SurfacePair = Readonly<{ point: number; face: number }>
export type SurfaceCandidate = Readonly<{
  kind: 'surface'
  friction: number
  owner: Pick<Cloth['geometry'], 'key' | 'revision' | 'topology' | 'space'>
  face: number
  vertices: Cell
  minimum: number
  faceKey: string
  pointKey: string
}>
export type SurfaceContact = Readonly<{
  kind: 'contact'
  feature: 'vertexFace'
  friction: number
  coefficients: Vector
  vertices: Cell
  minimum: number
  normal: Vector
  weights: Vector
  time: number
  faceKey: string
  pointKey: string
}>

/** Select non-neighboring vertex/triangle pairs before integration. A budget overrun rejects all candidates. */
export function surfaceContacts(
  pairs: readonly SurfacePair[],
  budget: number,
  c: Cloth,
  friction = 0,
): SurfaceCandidate[] {
  validateFriction(friction)
  if (!Number.isSafeInteger(budget) || budget < 0) reject('cloth.budget')
  const { pointKeys, faceKeys, corners, key, revision, topology, space } = c.geometry
  const owner = { key, revision, topology, space }
  const neighbors = adjacency(c)
  const result = new Map<string, SurfaceCandidate>()
  for (const { point, face } of pairs) {
    if (
      !Number.isSafeInteger(point) ||
      !Number.isSafeInteger(face) ||
      !pointKeys[point] ||
      !faceKeys[face]
    )
      reject('cloth.index')
    const [a, b, d] = corners.slice(face * 3, face * 3 + 3)
    if ([a, b, d].some((i) => neighbors[point].has(i))) continue
    const faceKey = faceKeys[face],
      pointKey = pointKeys[point]
    result.set(JSON.stringify([pointKey, faceKey]), {
      kind: 'surface',
      friction,
      owner,
      face,
      vertices: [point, a, b, d],
      minimum: c.thickness,
      pointKey,
      faceKey,
    })
    if (result.size > budget) reject('cloth.budget')
  }
  return [...result.keys()].sort().map((k) => result.get(k)!)
}
/** Reject contact plans compiled for a different source topology, coordinate system or thickness. */
export function verifyCandidate(rule: SurfaceCandidate | EdgeCandidate, c: Cloth) {
  validateFriction(rule.friction)
  if (rule.kind === 'edge') {
    const g = c.geometry,
      { owner, vertices } = rule
    if (
      owner.key !== g.key ||
      owner.space !== g.space ||
      owner.revision !== g.revision ||
      owner.topology !== g.topology ||
      rule.minimum !== c.thickness ||
      vertices.length !== 4 ||
      vertices.some((k, j) => g.pointKeys[k] !== rule.keys[j])
    )
      reject('cloth.staleCandidate')
    return
  }
  const { owner, face, vertices } = rule,
    g = c.geometry
  if (
    owner.key !== g.key ||
    owner.space !== g.space ||
    owner.topology !== g.topology ||
    owner.revision !== g.revision ||
    rule.minimum !== c.thickness ||
    g.faceKeys[face] !== rule.faceKey ||
    g.pointKeys[vertices[0]] !== rule.pointKey ||
    vertices.length !== 4 ||
    vertices.slice(1).some((k, j) => g.corners[face * 3 + j] !== k)
  )
    reject('cloth.staleCandidate')
}
/** Evaluate the first contact with the full clearance, including face edges and collapsed elements. */
export function sweptContact(
  rule: SurfaceCandidate | EdgeCandidate,
  before: Vectors,
  after: Vectors,
): CollisionHit | undefined {
  const hit = dynamics.sweep(
    rule.kind === 'edge' ? 'edgeEdge' : 'vertexFace',
    before,
    after,
    rule.minimum,
  )
  if (!hit) return
  return rule.kind === 'edge'
    ? { ...rule, ...hit, feature: 'edgeEdge', kind: 'contact' }
    : { ...rule, ...hit, feature: 'vertexFace', kind: 'contact' }
}
/** Form a unilateral normal constraint from one contact and its three barycentric reactions. */
export function contactConstraint(r: CollisionHit, p: Vectors) {
  const relative = r.coefficients.reduce((s, b, i) => add(s, mul(p[i], b)), [0, 0, 0])
  return {
    value: dot(r.normal, relative) - r.minimum,
    gradients: r.coefficients.map((b) => mul(r.normal, b)),
  }
}

function adjacency(c: Cloth) {
  const { pointKeys, corners } = c.geometry
  const neighbors = pointKeys.map((_, i) => new Set([i]))
  function edge(a: number, b: number) {
    neighbors[a].add(b)
    neighbors[b].add(a)
  }
  for (const panel of c.panels) panel.forEach((a, i) => edge(a, panel[(i + 1) % panel.length]))
  for (let i = 0; i < corners.length; i += 3) {
    edge(corners[i], corners[i + 1])
    edge(corners[i + 1], corners[i + 2])
    edge(corners[i + 2], corners[i])
  }
  return neighbors
}
function validateFriction(mu: number) {
  if (!Number.isFinite(mu) || mu < 0) reject('cloth.friction')
}
type Segment = readonly [number, number]
export type EdgePair = Readonly<{ a: Segment; b: Segment }>
export type EdgeCandidate = Readonly<{
  kind: 'edge'
  vertices: Cell
  owner: SurfaceCandidate['owner']
  keys: readonly string[]
  friction: number
  minimum: number
}>
export type EdgeContact = Readonly<{
  kind: 'contact'
  feature: 'edgeEdge'
  vertices: Cell
  keys: readonly string[]
  friction: number
  minimum: number
  time: number
  normal: Vector
  weights: Vector
  coefficients: Vector
}>
export type CollisionHit = SurfaceContact | EdgeContact
/** Compile disjoint non-neighboring panel or mesh edges. Friction is the nonnegative Coulomb coefficient. */
export function edgeContacts(
  pairs: readonly EdgePair[],
  budget: number,
  c: Cloth,
  friction = 0,
): EdgeCandidate[] {
  validateFriction(friction)
  if (!Number.isSafeInteger(budget) || budget < 0) reject('cloth.budget')
  const neighbors = adjacency(c),
    { key, topology, space, revision, pointKeys } = c.geometry
  const result = new Map<string, EdgeCandidate>()
  function ordered([i, j]: Segment): Segment {
    if (!Number.isSafeInteger(i) || !Number.isSafeInteger(j) || i === j || !neighbors[i]?.has(j))
      reject('cloth.edge')
    return pointKeys[i] < pointKeys[j] ? [i, j] : [j, i]
  }
  for (const pair of pairs) {
    let a = ordered(pair.a),
      b = ordered(pair.b)
    if (a.some((i) => b.some((j) => neighbors[i].has(j)))) continue
    if (pointKeys[a[0]] > pointKeys[b[0]]) [a, b] = [b, a]
    const vertices: Cell = [...a, ...b],
      keys = vertices.map((k) => pointKeys[k])
    result.set(JSON.stringify(keys), {
      kind: 'edge',
      vertices,
      keys,
      owner: { key, topology, space, revision },
      friction,
      minimum: c.thickness,
    })
    if (result.size > budget) reject('cloth.budget')
  }
  return [...result.keys()].sort().map((k) => result.get(k)!)
}
