import { z } from 'zod'

const n = z.number()
const meters = n.min(-50000).max(50000)
const vector = z.tuple([meters, meters, meters])
const positive = n.positive().max(50000)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const angle = n.min(-360).max(360)
const pose = z.strictObject({ eye: vector, target: vector, fov: n.min(10).max(110) })
const feature = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('viaduct'),
    path: z.array(vector).min(2).max(32),
    width: positive,
    spans: z.int().min(2).max(160),
    pylon: positive,
  }),
  z.strictObject({
    kind: z.literal('halo'),
    center: vector,
    radius: positive,
    yaw: angle,
    tilt: angle,
    width: positive,
    segments: z.int().min(12).max(320),
  }),
  z.strictObject({
    kind: z.literal('spire'),
    base: vector,
    height: positive,
    width: positive,
    yaw: angle,
  }),
])
const key = pose.extend({ at: n.min(0).max(3600) })
const camera = z
  .array(key)
  .min(2)
  .max(64)
  .superRefine((points, ctx) => {
    for (const [i, p] of points.entries()) {
      if (i === 0 ? p.at !== 0 : p.at <= points[i - 1].at)
        ctx.addIssue({
          code: 'custom',
          path: [i, 'at'],
          message: 'Start at zero and use strictly increasing time in seconds',
        })
      if (Math.hypot(...p.eye.map((x, k) => x - p.target[k])) < 0.01)
        ctx.addIssue({ code: 'custom', path: [i, 'target'], message: 'Camera has no direction' })
    }
  })
export const worldSchema = z.strictObject({
  version: z.literal(1),
  name: z.string().trim().min(1).max(60),
  seed: z.uint32(),
  terrain: z.strictObject({
    profile: z.enum(['alpine', 'mesa']),
    relief: positive,
    frequency: positive,
    valley: positive,
    rock: color,
    high: color,
    snowLine: meters,
  }),
  water: z.strictObject({ level: meters, color: color }).nullable(),
  environment: z.strictObject({
    zenith: color,
    horizon: color,
    sun: color,
    azimuth: angle,
    elevation: n.min(1).max(80),
    haze: n.min(0).max(3),
    clouds: n.min(0).max(1),
    wind: n.min(-100).max(100),
  }),
  architecture: z.strictObject({
    alloy: color,
    trim: color,
    signal: color,
    features: z.array(feature).max(32),
  }),
  camera,
  render: z.strictObject({
    bloom: n.min(0).max(1).default(0),
    terrainCells: z.int().min(64).max(640).default(384),
    exposure: n.min(0.1).max(4),
    resolution: n.min(0.4).max(2),
  }),
})
export type World = z.infer<typeof worldSchema>
export type Vec3 = z.infer<typeof vector>
export type Pose = z.infer<typeof pose>
export type Feature = z.infer<typeof feature>
export function parseWorld(source: string): World {
  const result = worldSchema.safeParse(JSON.parse(source))
  if (!result.success)
    throw new Error(
      result.error.issues
        .slice(0, 3)
        .map((i) => i.path.join('.') + ' ' + i.message)
        .join('\n'),
    )
  return result.data
}
