import { z } from 'zod'
import type { Note } from './Annotations'
import { pinEvidence } from './input'

const wing = z.enum(['east', 'west'])
const count = z.int().nonnegative()
const name = z.string().min(1).max(256)
const unit = z.number().min(0).max(1)
const point = z.tuple([unit, unit])
const vector = z.tuple([z.number(), z.number(), z.number()])
const matrix = z.array(z.number()).length(16)
const yaw = z.number().min(-180).max(180)

export const poseSchema = z.strictObject({
  x: z.number().min(-3.65).max(3.65),
  y: z
    .number()
    .min(1.7)
    .max(1.7 + 22 * 0.17),
  z: z.number().min(-8.6).max(11.5),
  yaw,
  pitch: z.number().min(-78).max(78),
  fov: z.number().min(28).max(78),
})
export const passageSchema = z.strictObject({ wing, yaw })
const frame = z.strictObject({
  host: name,
  branch: z.literal('A'),
  view: z.literal('A · 플레이'),
  owner: z.literal(1),
  revision: count,
  device: count.positive(),
  serial: count.positive(),
  frame: z.number().nonnegative(),
  tick: count,
  material: name,
  size: z.tuple([count.positive(), count.positive()]),
  camera: matrix,
  projection: matrix,
  pose: poseSchema.optional(),
  passage: passageSchema.optional(),
})
const anchor = z.strictObject({ id: name, label: name, triangle: count, local: vector, world: vector })
const ink = z.strictObject({
  contour: z.array(point).min(2).max(161),
  samples: z
    .array(z.union([anchor, z.strictObject({ world: vector })]))
    .min(2)
    .max(161),
  freeDepth: z.number().positive().optional(),
})
const target = z
  .strictObject({
    birth: name,
    wing,
    part: z.enum(['left', 'right', 'top']),
    surface: z.enum(['+X', '-X', '+Y', '-Y', '+Z', '-Z']),
    instance: name,
    triangle: count,
    asset: name,
    call: z.enum(['facility.frame', 'doorBlocks']),
    arg: wing,
    sourceArg: z.enum(['common', 'east', 'west']),
    local: vector,
  })
  .refine(
    (t) =>
      t.birth === (t.wing === 'east' ? 'e1' : 'w1') &&
      t.instance === t.wing + '.' + t.part &&
      t.arg === t.wing &&
      (t.sourceArg === 'common' || t.sourceArg === t.wing),
  )
const stats = z.strictObject({
  fps: z.number().positive(),
  frameMs: z.number().positive(),
  stepMs: z.number().nonnegative(),
  frames: count.positive(),
  steps: count.positive(),
})
const points = z.array(point).min(1).max(2048)
const note = z
  .strictObject({
    id: z
      .string()
      .regex(/^f[1-9]\d{0,15}$/)
      .refine((id) => Number.isSafeInteger(Number(id.slice(1)))),
    author: z.literal('editor'),
    location: z.enum(['atrium', 'passage']),
    intent: z
      .string()
      .max(1200)
      .refine((text) => !!text.trim()),
    kind: z.enum(['select', 'comment', 'performance', 'region', 'ellipse', 'pen', 'arrow']),
    color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
    points,
    line: points.optional(),
    frame,
    anchor: anchor.optional(),
    target: target.optional(),
    ink: ink.optional(),
    stats: stats.optional(),
    span: z
      .strictObject({ clock: z.literal('c1'), start: count, end: count })
      .refine((s) => s.start < s.end)
      .optional(),
    expires: count.nullable(),
  })
  .refine(({ location, frame, kind, anchor, target, ink, stats, points, line }) => {
    const hall = location === 'atrium'
    if (!!frame.pose !== hall || !!frame.passage === hall) return false
    if (stats && kind !== 'performance') return false
    if (kind === 'select' || kind === 'comment') {
      if (line || ink || points.length !== 1) return false
      if (kind === 'comment') return !target && !anchor
      return hall ? !target && !!anchor?.id.startsWith('atrium.') : !anchor && !!target
    }
    if (target || anchor || points.length < 2) return false
    if (kind !== 'pen' && kind !== 'arrow' && points.length !== 2) return false
    if (
      line &&
      (line.length !== points.length ||
        line.some(([x, y], i) => x !== points[i][0] || y !== points[i][1]))
    )
      return false
    if (!ink) return true
    if (kind === 'performance' || ink.contour.length !== ink.samples.length) return false
    const surfaces = ink.samples.filter((sample) => 'id' in sample)
    return surfaces.length
      ? ink.freeDepth === undefined && surfaces.every((s) => s.id.startsWith(location + '.'))
      : ink.freeDepth === (hall ? 5 : 20)
  })

/** Validate a single saved annotation before attaching immutable evidence to the current view. */
export function readNote(input: unknown): Note | undefined {
  const parsed = note.safeParse(input)
  return parsed.success ? pinEvidence(parsed.data) : undefined
}
