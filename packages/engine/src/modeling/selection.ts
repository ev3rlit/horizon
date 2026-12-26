import { z } from 'zod'
import { sameData } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { collection, compare, compile, execute, field, fields, inputs } from '../operation/index.js'
import { attempt, type Result } from '../result.js'
import { determinant, type Affine } from './compile.js'
import type { XYZ } from './schema.js'
import type { ElementKey, SolidFace, SolidPart } from './solid.js'
import { checked, fail } from './source.js'
import { dot, faceArea, faceNormal } from './topology.js'

export type FaceQuery = Readonly<{
  space: 'local' | 'world'
  axis: XYZ
  minDot: number
  expect: 'one' | 'nonempty' | 'many'
  pin?: ElementKey
}>
export type FaceSelection = Readonly<{
  owner: SolidPart
  faces: readonly SolidFace[]
  area: number
}>

function transformed([x, y, z]: XYZ, m: Affine): XYZ {
  // Translation cancels in vector area. Omitting it avoids cancellation far from the origin.
  return [x * m[0] + y * m[3] + z * m[6], x * m[1] + y * m[4] + z * m[7], x * m[2] + y * m[5] + z * m[8]]
}
const table = {
  faces: z.array(z.strictObject({ key: z.string(), score: z.number(), area: z.number() })),
  threshold: z.number(),
}
function queryPlan() {
  const { faces, threshold } = inputs(table)
  const matching = collection.filter(faces, compare.atLeast(field<number>('score'), threshold))
  return checked(
    compile(
      fields({
        keys: collection.map(matching, field<string>('key')),
        area: collection.sum(matching, field<number>('area')),
      }),
      { inputs: table },
    ),
  )
}
let query: ReturnType<typeof queryPlan> | undefined

/** Select oriented faces and measure their combined area. Matching a pin never falls back
 * to a different element, even if the number of candidates remains unchanged. */
export function selectModelFaces(owner: SolidPart, filter: FaceQuery): Result<FaceSelection> {
  return attempt(() => {
    const { solid, matrix: m } = owner
    const axis = normalized3(filter.axis)
    if (!axis || !axis.every(Number.isFinite)) fail('axis', ['axis'])
    if (!(filter.minDot >= -1 && filter.minDot <= 1)) fail('threshold', ['minDot'])
    const world = filter.space === 'world'
    const measured = world ? { ...solid, vertices: solid.vertices.map((p) => transformed(p, m)) } : solid
    const det = determinant(m)
    if (world && (!det || !Number.isFinite(det))) fail('transform', ['input'])
    const sign = world && det < 0 ? -1 : 1
    const byKey = new Map<string, SolidFace>()
    const faces = solid.faces.map((face, index) => {
      const key = JSON.stringify(face.key)
      if (byKey.has(key)) fail('duplicateKey', ['faces', index])
      byKey.set(key, face)
      return { key, area: faceArea(measured, face), score: sign * dot(axis, faceNormal(measured, face)) }
    })
    const { keys, area } = checked(
      execute((query ??= queryPlan()), { inputs: { faces, threshold: filter.minDot } }),
    )
    if (!keys.length && (filter.expect !== 'many' || filter.pin)) fail('missing', ['expect'])
    if (keys.length > 1 && (filter.expect === 'one' || filter.pin)) fail('ambiguous', ['expect'])
    const selected = keys.map((key) => byKey.get(key)!)
    if (filter.pin && !sameData(selected[0].key, filter.pin)) fail('retargeted', ['pin'])
    return Object.freeze({ owner, faces: Object.freeze(selected), area })
  })
}

/** Resolve exactly one selected face on its originating evaluation and placement. */
export function selectedFace(part: SolidPart, selection: FaceSelection): Result<SolidFace> {
  return attempt(() => {
    if (selection.owner !== part) fail('selectionOwner', ['faces'])
    if (selection.faces.length !== 1) fail(selection.faces.length ? 'ambiguous' : 'missing', ['faces'])
    if (!part.solid.faces.includes(selection.faces[0])) fail('missing', ['faces'])
    return selection.faces[0]
  })
}
