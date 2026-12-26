import { z } from 'zod'
import { attempt } from './result.js'
import { clipping } from './policy.js'

/** A vertical aperture is either an angle in degrees or a span in metres. */
export const projectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('perspective'), fov: z.number().gt(0).lt(180) }),
  z.strictObject({ kind: z.literal('orthographic'), height: z.number().positive() }),
])
export type Projection = z.infer<typeof projectionSchema>
/** A perspective lens. The vertical field of view is in degrees. */
export const perspective = (fov: number) => ({ kind: 'perspective', fov }) as const
/** A lens without perspective. The height is what the camera sees, in metres. */
export const orthographic = (height: number) => ({ kind: 'orthographic', height }) as const
const gateSchema = z
  .strictObject({
    projection: projectionSchema,
    aspect: z.number().positive(),
    near: z.number().nonnegative(),
    far: z.number().positive(),
  })
  .superRefine(({ projection, near, far }, ctx) => {
    if (projection.kind === 'perspective' && !near)
      ctx.addIssue({
        code: 'custom',
        path: ['near'],
        message: 'Perspective requires a positive near plane.',
      })
    if (far <= near) ctx.addIssue({ code: 'custom', path: ['far'], message: 'Far must be beyond near.' })
  })
export type ClipRange = { near: number; far: number }
/** Symmetric near plane in camera-local metres, looking along -Z. */
export function compileProjection(projection: Projection, aspect: number, range: ClipRange = clipping) {
  const gate = gateSchema.parse({ projection, aspect, near: range.near, far: range.far })
  const lens = Object.freeze(gate.projection)
  const top =
    lens.kind === 'orthographic' ? lens.height / 2 : gate.near * Math.tan((lens.fov * Math.PI) / 360)
  const right = top * gate.aspect
  if (
    ![top, right, 1 / top, 1 / right, 1 / (gate.far - gate.near)].every(
      (v) => v > 0 && Number.isFinite(v),
    )
  )
    throw new RangeError('Invalid projection extent')
  return Object.freeze({ ...gate, projection: lens, left: -right, right, bottom: -top, top })
}
export type ProjectionPlan = ReturnType<typeof compileProjection>
export const compileProjectionResult = (...args: Parameters<typeof compileProjection>) =>
  attempt(() => compileProjection(...args), 'compile', 'projection.invalid')
