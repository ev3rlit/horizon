import { z } from 'zod'
import { freeze } from '../declarations.js'
import { determinant, instancesFrom, multiply, placed, type Affine, type ModelPlan } from './compile.js'
import type { SolidPart } from './solid.js'
import { fail, located } from './source.js'

const xyz = z.tuple([z.number(), z.number(), z.number()])
const row = z.strictObject({
  site: z.array(z.string().min(1)).min(1),
  position: xyz,
  rotation: xyz.optional(),
  scale: xyz.optional(),
})

function validate(matrix: Affine) {
  const det = determinant(matrix)
  if (!det || !Number.isFinite(det) || !matrix.every(Number.isFinite)) fail('transform', ['position'])
}

// Keep a base primitive lazy. A placed copy only owns its matrix and path.
export function placePart(
  id: string,
  original: SolidPart,
  matrix: Affine,
  placements?: SolidPart['placements'],
): SolidPart {
  validate(matrix)
  return Object.freeze({
    id,
    matrix: freeze(matrix),
    color: original.color,
    ...(original.deformation && { deformation: original.deformation }),
    ...(original.role !== undefined && { role: original.role }),
    ...(placements && { placements: freeze(placements) }),
    get solid() {
      return original.solid
    },
  })
}

/** Validate rows and the full product before allocating the expanded set. */
export function repeatParts(
  id: string,
  raw: unknown,
  children: readonly SolidPart[],
  primitive: ModelPlan | undefined,
  limit: number,
  remaining: number,
) {
  if (!Array.isArray(raw)) fail('output', [])
  if (raw.length > limit || raw.length * children.length > remaining)
    fail('limit', [], { rows: raw.length, children: children.length, limit, remaining })
  const seen = new Set<string>()
  const rows = raw.map((value, i) =>
    located([i], () => {
      const r = row.parse(value)
      const token = JSON.stringify(r.site)
      if (seen.has(token)) fail('duplicateKey', ['site'])
      seen.add(token)
      return { ...r, id: token }
    }),
  )
  // A direct box uses the normal renderer-independent model sharing path.
  const instances = primitive && instancesFrom(primitive, rows).instances
  return rows.flatMap((r, i) =>
    located([i], () => {
      const base = instances?.[i].matrix ?? placed(r)
      validate(base)
      return children.map((part) => {
        const paths = [r.site, ...(part.placements ?? [])]
        const matrix = instances ? base : multiply(base, part.matrix)
        return placePart(JSON.stringify([id, ...paths]), part, matrix, paths)
      })
    }),
  )
}
