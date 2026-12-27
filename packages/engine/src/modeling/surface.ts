import {
  geometry,
  add,
  mul,
  sub,
  reject,
  vector,
  type Geometry,
  type Vector,
  type Version,
} from '../geometry/index.js'

/** A ribbon is parameterized by section distance. Each span owns its UV island. */
export type Ribbon = Readonly<{
  key: string
  sections: readonly { key: string; length: number; end: string; edge: string }[]
  origin: string
  edge: string
  width: number
}>
export type Sculpt = Readonly<{ vertex: string; radius: number; offset: Vector }>
export type SurfaceSource = Readonly<{
  kind: 'modeling.source'
  version: 1
  key: string
  revision: Version
  topology: Version
  ribbons: readonly Ribbon[]
  edits: readonly Sculpt[]
}>
export type EvaluatedModel = Readonly<{
  source: SurfaceSource
  geometry: Geometry
  u: Readonly<Record<string, number>>
  spans: readonly { key: string; start: string; end: string; length: number }[]
  changed: readonly string[]
}>
/** Describe a versioned collection of ribbons before placement. */
function source(
  key: string,
  ribbons: readonly Ribbon[],
  revision: Version = 1,
  topology: Version = 1,
): SurfaceSource {
  return {
    kind: 'modeling.source',
    version: 1,
    key,
    revision,
    topology,
    ribbons: structuredClone(ribbons),
    edits: [],
  }
}
/** Append a local radial edit at a named point and advance the geometry revision. */
function sculpt(model: SurfaceSource, edit: Sculpt, revision: Version): SurfaceSource {
  if (revision === model.revision) reject('model.revision')
  return { ...model, revision, edits: [...model.edits, structuredClone(edit)] }
}
/** Attach a ribbon to an existing point with new geometry and topology revisions. */
function branch(
  model: SurfaceSource,
  ribbon: Ribbon,
  revision: Version,
  topology: Version,
): SurfaceSource {
  if (revision === model.revision || topology === model.topology) reject('model.revision')
  return { ...model, revision, topology, ribbons: [...model.ribbons, structuredClone(ribbon)] }
}
/** The first ribbon starts at the origin. Later ribbons can branch off any existing point. */
export function evaluateModel(src: SurfaceSource): EvaluatedModel {
  if (src.kind !== 'modeling.source' || src.version !== 1 || !src.ribbons.length) reject('model.source')
  const positions: number[][] = [],
    corners: number[] = [],
    pointKeys: string[] = [],
    uv: number[][] = [],
    faceKeys: string[] = [],
    cornerKeys: string[] = []
  const indices = new Map<string, number>(),
    u = new Map<string, number>(),
    changed = new Set<string>()
  const spans: { key: string; start: string; end: string; length: number }[] = []
  const point = (key: string, p: number[], t: number) => {
    if (indices.has(key)) reject('model.duplicate', key)
    indices.set(key, positions.length)
    pointKeys.push(key)
    positions.push(p)
    u.set(key, t)
    return positions.length - 1
  }
  for (const [i, r] of src.ribbons.entries()) {
    if (!r.sections.length || !(r.width > 0) || !Number.isFinite(r.width)) reject('model.ribbon', r.key)
    const len = r.sections.reduce((sum, s) => sum + s.length, 0)
    let a = i === 0 ? point(r.origin, [0, 0, 0], 0) : indices.get(r.origin)
    if (a === undefined) reject('model.origin', r.origin)
    let b = point(r.edge, add(positions[a], [0, r.width, 0]), 0)
    let x = 0
    for (const section of r.sections) {
      const { length, end, edge } = section
      if (!Number.isFinite(length) || length <= 0) reject('model.length', section.key)
      x += length
      const next = add(positions[a], [length, 0, 0])
      const c = point(end, next, x / len),
        d = point(edge, add(next, [0, r.width, 0]), x / len)
      corners.push(a, c, d, a, d, b)
      uv.push([0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1])
      const path = JSON.stringify([r.key, section.key])
      faceKeys.push(path + '/0', path + '/1')
      for (let j = 0; j < 6; j++) cornerKeys.push(path + '/' + j)
      spans.push({ key: path, start: pointKeys[a], end, length })
      a = c
      b = d
    }
  }
  for (const edit of src.edits) {
    const center = indices.get(edit.vertex)
    if (center === undefined || !Number.isFinite(edit.radius) || edit.radius <= 0)
      reject('model.sculpt', edit.vertex)
    const origin = positions[center],
      delta = vector(edit.offset)
    for (const [i, p] of positions.entries()) {
      const w = Math.max(0, 1 - Math.hypot(...sub(p, origin)) / edit.radius)
      if (w > 0) {
        positions[i] = add(p, mul(delta, w))
        changed.add(pointKeys[i])
      }
    }
  }
  const g = geometry.create({
    key: src.key,
    revision: src.revision,
    topology: src.topology,
    positions,
    pointKeys,
    corners,
    uv,
    faceKeys,
    cornerKeys,
  })
  return {
    source: src,
    geometry: geometry.directions(g),
    u: Object.fromEntries(u),
    spans,
    changed: [...changed],
  }
}
/** Build editable ribbons with separate point and UV corner identities. */
export const modeling = { source, sculpt, branch, evaluate: evaluateModel }
