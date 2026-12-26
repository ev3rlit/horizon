import { checkTree, freeze, walkData } from '../declarations.js'
import { placed } from './compile.js'
import type { ModelAssetRef, ModelAssets, SculptBrush } from './deform-types.js'
import { validateSolid } from './quality.js'
import type { Solid, SolidPart } from './solid.js'
import { elementKeySchema, fail, located } from './source.js'
import { cross, dot, inspectTopology, minus } from './topology.js'

export function approved<T extends { version: string }>(
  entries: Readonly<Record<string, T>> | undefined,
  ref: ModelAssetRef,
  path: string[],
) {
  if (!entries || !Object.hasOwn(entries, ref.asset))
    fail('missingAsset', [...path, 'asset'], { asset: ref.asset })
  const item = entries[ref.asset]
  if (!item || !ref.version || item.version !== ref.version)
    fail('assetVersion', [...path, 'version'], {
      asset: ref.asset,
      expected: ref.version,
      actual: item?.version ?? null,
    })
  return item
}

export function keyed(solid: Solid) {
  if (!solid.vertexKeys || solid.vertexKeys.length !== solid.vertices.length)
    fail('vertexKeys', ['input'])
  const indices = new Map<string, number>()
  for (const [i, key] of solid.vertexKeys.entries()) {
    if (!elementKeySchema.safeParse(key).success) fail('vertexKeys', ['input', 'vertexKeys', i])
    const token = JSON.stringify(key)
    if (indices.has(token)) fail('duplicateKey', ['input', 'vertexKeys', i])
    indices.set(token, i)
  }
  return indices
}

export function triangles(solid: Solid) {
  for (const [i, face] of solid.faces.entries())
    if (face.vertices.length !== 3) fail('triangles', ['input', 'faces', i])
}

// Validation in double precision alone cannot detect a collapse in a GPU position buffer.
export function displayTriangles(solid: Solid, indices: Iterable<number> = solid.faces.keys()) {
  for (const i of indices) {
    const p = solid.faces[i].vertices.map((k) => solid.vertices[k])
    const narrowed = p.map(([x, y, z]) => [Math.fround(x), Math.fround(y), Math.fround(z)] as const)
    const area = (v: typeof p) => cross(minus(v[1], v[0]), minus(v[2], v[0]))
    const align = dot(area(p), area(narrowed))
    if (!(align > 0 && Number.isFinite(align))) fail('precision', ['faces', i])
  }
}

/** Read a pinned local shape and resolve each named attachment to one editable vertex. */
export function assetPart(options: ModelAssetRef & { id: string }, assets?: ModelAssets): SolidPart {
  const shape = approved(assets?.shapes, options, [])
  if (shape.space !== 'local') fail('space', ['asset', 'space'])
  if (shape.unit !== 'm') fail('unit', ['asset', 'unit'])
  if (shape.usage !== 'surface' && shape.usage !== 'solid') fail('usage', ['asset', 'usage'])
  const color = shape.color ?? '#ffffff'
  if (!/^#[\da-f]{6}$/i.test(color)) fail('color', ['asset', 'color'])
  const solid = located(['asset'], () => {
    let immutable = Object.isFrozen(shape.solid)
    walkData(shape.solid, {
      checked(value) {
        if (immutable && value && typeof value === 'object') immutable = Object.isFrozen(value)
      },
    })
    validateSolid(shape.solid, shape.usage)
    for (const [i, face] of shape.solid.faces.entries())
      if (!elementKeySchema.safeParse(face.key).success) fail('missing', ['faces', i, 'key'])
    const lookup = keyed(shape.solid)
    for (const [name, key] of Object.entries(shape.attachments ?? {}))
      if (!name || !lookup.has(JSON.stringify(key))) fail('attachment', ['attachments', name])
    return immutable ? shape.solid : structuredClone(shape.solid)
  })
  return freeze({
    id: options.id,
    solid,
    matrix: placed({}),
    color,
    deformation: {
      usage: shape.usage,
      asset: { id: options.id, asset: options.asset, version: options.version },
      ...(shape.attachments && { attachments: structuredClone(shape.attachments) }),
    },
  })
}

/** Displace selected editing vertices once. Preserve seam UVs and report only incident faces. */
export function sculptPart(original: SolidPart, brush: SculptBrush): SolidPart {
  if (original.deformation?.skin) fail('bound', ['input'])
  checkTree(brush)
  if (!brush.keys.length) fail('missing', ['keys'])
  if (!(brush.radius > 0)) fail('radius', ['radius'])
  if (brush.falloff !== 'quadratic') fail('falloff', ['falloff'])
  if (brush.center.length !== 3 || brush.delta.length !== 3) fail('vector', ['center'])
  const { solid } = original
  const lookup = keyed(solid)
  triangles(solid)
  const vertices = solid.vertices.slice()
  const seen = new Set<number>(),
    moved = new Set<number>()
  for (const [i, key] of brush.keys.entries()) {
    const index = lookup.get(JSON.stringify(key))
    if (index === undefined) fail('missing', ['keys', i])
    if (seen.has(index)) fail('duplicateKey', ['keys', i])
    seen.add(index)
    const point = solid.vertices[index]
    const weight = Math.max(0, 1 - Math.hypot(...minus(point, brush.center)) / brush.radius) ** 2
    if (!weight) continue
    const move = (k: number) => (brush.delta[k] === 0 ? point[k] : point[k] + brush.delta[k] * weight)
    const next = [move(0), move(1), move(2)] as const
    if (next.some((v, k) => v !== point[k])) {
      vertices[index] = next
      moved.add(index)
    }
  }
  const usage = original.deformation?.usage ?? 'solid'
  const output = moved.size ? { ...solid, vertices } : solid
  validateSolid(output, usage)
  const changed = new Set<number>()
  for (const { vertex, face } of inspectTopology(solid).corners) if (moved.has(vertex)) changed.add(face)
  displayTriangles(output, changed)
  const sculpt = {
    owner: original.id,
    id: brush.id,
    original: solid,
    changedVertices: Array.from(moved, (i) => solid.vertexKeys![i]),
    changedFaces: Array.from(changed, (i) => solid.faces[i].key),
  }
  return freeze({
    ...original,
    id: brush.id,
    solid: output,
    deformation: { ...original.deformation, usage, sculpt },
  })
}
