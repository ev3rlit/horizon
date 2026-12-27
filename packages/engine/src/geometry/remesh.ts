import { add, mul, reject, unit, vector, dot, sub, cross, type Vectors } from './affine.js'
import { geometry, type Geometry, type Correspondence, type Parents, type Version } from './index.js'
export type TriangleRecipe = Readonly<{
  key: string
  source: string
  points: readonly [string, string, string]
}>
export type Remesh = Readonly<{
  revision: Version
  topology: Version
  parents: Parents
  faces: readonly TriangleRecipe[]
}>
function interpolate(
  values: Vectors,
  keys: readonly string[],
  targetKeys: readonly string[],
  parents: Parents,
) {
  const byKey = new Map(keys.map((k, i) => [k, values[i]]))
  return targetKeys.map((k) => {
    const row = parents[k]
    if (!row?.length) reject('geometry.missing', k)
    const first = byKey.get(row[0].key)
    if (!first) reject('geometry.missing', k)
    return row.reduce(
      (s, p) => {
        const v = byKey.get(p.key)
        if (!v) reject('geometry.missing', p.key)
        return add(s, mul(vector(v, first.length), p.factor))
      },
      first.map(() => 0),
    )
  })
}
/** Rebuild corner attributes using only the original triangle selected for each new face. */
export function transferCorners(values: Vectors, map: Correspondence) {
  const { from, to } = map
  if (values.length !== from.corners.length) reject('geometry.count')
  if (!map.cornerParents) {
    if (
      from.key !== to.key ||
      from.topology !== to.topology ||
      from.cornerKeys.length !== to.cornerKeys.length ||
      from.cornerKeys.some(
        (k, i) =>
          k !== to.cornerKeys[i] || from.pointKeys[from.corners[i]] !== to.pointKeys[to.corners[i]],
      )
    )
      reject('morph.cornerMap')
    return values.map((v) => [...v])
  }
  return interpolate(values, from.cornerKeys, to.cornerKeys, map.cornerParents)
}
/** Retessellate a bind surface from explicit point parents and per-triangle provenance. Never interpolate corners across UV islands. */
export function remesh(from: Geometry, recipe: Remesh) {
  const { revision, topology, parents, faces } = recipe
  if (
    from.sample ||
    from.stage !== 'bind' ||
    revision === from.revision ||
    topology === from.topology ||
    !faces.length
  )
    reject('geometry.revision')
  const pointKeys = Object.keys(parents)
  const index = new Map(pointKeys.map((k, i) => [k, i]))
  const positionShell = geometry.create({
    key: from.key,
    space: from.space,
    revision,
    topology,
    pointKeys,
    positions: pointKeys.map(() => [0, 0, 0]),
  })
  const basis = geometry.correspond(from, positionShell, parents)
  const positions = interpolate(from.positions, from.pointKeys, pointKeys, basis.parents)
  const faceIndex = new Map(from.faceKeys.map((k, i) => [k, i]))
  const corners: number[] = [],
    cornerKeys: string[] = [],
    faceKeys: string[] = []
  const rows: Record<string, Parents[string]> = Object.create(null)
  const faceParents: Record<string, string> = Object.create(null)
  for (const face of faces) {
    const original = faceIndex.get(face.source)
    if (original === undefined || face.points.length !== 3 || new Set(face.points).size !== 3)
      reject('geometry.sourceFace', face.key)
    const tri = geometry.triangle(from, original)
    faceKeys.push(face.key)
    faceParents[face.key] = face.source
    for (const [j, k] of face.points.entries()) {
      const point = index.get(k)
      if (point === undefined) reject('geometry.missing', k)
      const id = JSON.stringify([face.key, j])
      corners.push(point)
      cornerKeys.push(id)
      rows[id] = basis.parents[k]
        .filter((p) => p.factor > 0)
        .map(({ key, factor }) => {
          const corner = tri.pointKeys.indexOf(key)
          if (corner < 0) reject('geometry.island', id, key)
          return { key: tri.cornerKeys[corner], factor }
        })
    }
    const [a, b, c] = corners.slice(-3).map((i) => positions[i])
    if (dot(cross(sub(b, a), sub(c, a)), cross(tri.u, tri.v)) <= 0) reject('geometry.winding', face.key)
  }
  const values = (v: Vectors) => interpolate(v, from.cornerKeys, cornerKeys, rows)
  const normals = from.normals && values(from.normals).map(unit)
  const tangents =
    from.tangents &&
    values(from.tangents).map((t, i) => {
      if (Math.abs(Math.abs(t[3]) - 1) > 1e-9) reject('geometry.handedness', i)
      const n = normals![i],
        xyz = t.slice(0, 3)
      return [...unit(sub(xyz, mul(n, dot(n, xyz)))), Math.sign(t[3])]
    })
  const to = geometry.create({
    key: from.key,
    revision,
    topology,
    space: from.space,
    positions,
    pointKeys,
    corners,
    cornerKeys,
    faceKeys,
    normals,
    tangents,
    uv: from.uv && values(from.uv),
  })
  const map: Correspondence = Object.freeze({
    ...basis,
    to,
    cornerParents: Object.freeze(rows),
    faceParents: Object.freeze(faceParents),
  })
  return { geometry: to, map }
}
