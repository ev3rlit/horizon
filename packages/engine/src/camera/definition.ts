/** Versioned camera definitions can be shared by gameplay and authored sequences. */
import { z } from 'zod'
import { snapshot } from '../cinematic/data.js'

const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
const nat = z.int().nonnegative()
const vec = z.tuple([z.number(), z.number(), z.number()])
const common = {
  mode: z.enum(['mount', 'follow', 'orbit', 'rail']),
  offset: vec,
  damping: z.number().nonnegative(),
  rail: z.array(vec).min(2).optional(),
  eye: vec.optional(),
  up: vec.optional(),
  pathTime: z.enum(['distance', 'segment']).optional(),
  pathSpace: z.enum(['world', 'target']).optional(),
  pathEase: z.enum(['linear', 'smoothstep']).optional(),
  clearanceM: z.number().nonnegative().optional(),
  shakeM: z.number().nonnegative().optional(),
  pitch: z.number().optional(),
  yaw: z.number().optional(),
  size: z.number().positive().optional(),
  requireSpace: z.boolean().optional(),
  subtitles: z.boolean().optional(),
  nearM: z.number().positive().optional(),
  farM: z.number().positive().optional(),
}
const rigBody = z
  .union([
    z.strictObject({ ...common, verticalRad: z.number().positive().lt(Math.PI) }),
    z.strictObject({ ...common, heightM: z.number().positive() }),
  ])
  .refine((body) => (body.nearM ?? 0.1) < (body.farM ?? 1000))
  .refine(
    (body) => body.mode === 'rail' || (body.pathEase === undefined && body.pathSpace === undefined),
  )
export const definitionSchema = z.strictObject({ call: id, v: nat.positive(), body: rigBody })
export type Definition = z.infer<typeof definitionSchema>

/** Define a replaceable public rig call. */
export function defineRig(call: string, body: Definition['body'], v = 1): Definition {
  return snapshot({ call, v, body })
}
/** Group independently authored definitions without giving them execution rights. */
export function library(...sets: (Definition | readonly Definition[])[]): readonly Definition[] {
  return snapshot(sets.flat())
}
