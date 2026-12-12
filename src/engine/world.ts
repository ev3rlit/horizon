import { findNodeAtLocation, parseTree, type ParseError } from 'jsonc-parser'
import { z } from 'zod'

const n = z.number()
const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/, '영문자로 시작하는 48자 이내 식별자가 필요합니다.')
const meters = n.min(-50000).max(50000)
const vector = z.tuple([meters, meters, meters])
const positive = n.min(0.01).max(50000)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const angle = n.min(-360).max(360)
const pose = z.strictObject({ eye: vector, target: vector, fov: n.min(10).max(110) })
const feature = z.discriminatedUnion('kind', [
  z.strictObject({
    id: id.optional(),
    kind: z.literal('viaduct'),
    path: z.array(vector).min(2).max(32),
    width: positive,
    spans: z.int().min(2).max(160),
    pylon: positive,
  }),
  z.strictObject({
    id: id.optional(),
    kind: z.literal('halo'),
    center: vector,
    radius: positive,
    yaw: angle,
    tilt: angle,
    width: positive,
    segments: z.int().min(12).max(320),
  }),
  z.strictObject({
    id: id.optional(),
    kind: z.literal('spire'),
    repeat: z
      .strictObject({
        count: z.int().min(2).max(48),
        spacing: positive,
        heading: angle,
        variation: n.min(0).max(0.75).default(0),
      })
      .optional(),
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
          message: '첫 시각은 0초여야 하며 이후 시각은 앞의 키보다 커야 합니다.',
        })
      if (Math.hypot(...p.eye.map((x, k) => x - p.target[k])) < 0.01)
        ctx.addIssue({
          code: 'custom',
          path: [i, 'target'],
          message: '카메라와 주시점은 1 cm 이상 떨어져야 합니다.',
        })
    }
  })
export const worldSchema = z
  .strictObject({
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
    rocks: z
      .array(
        z.strictObject({
          id,
          center: z.tuple([n.min(-16000).max(16000), n.min(-16000).max(16000)]),
          radius: n.min(1).max(8000),
          count: z.int().min(1).max(4000),
          size: z.tuple([n.min(0.1).max(200), n.min(0.1).max(200)]),
        }),
      )
      .max(8)
      .optional(),
    camera,
    render: z.strictObject({
      bloom: n.min(0).max(1).default(0),
      terrainCells: z.int().min(64).max(640).default(384),
      exposure: n.min(0.1).max(4),
      resolution: n.min(0.4).max(2),
    }),
  })
  .superRefine((w, ctx) => {
    const ids = new Set<string>()
    function check(value: string, path: (string | number)[]) {
      if (ids.has(value)) ctx.addIssue({ code: 'custom', path, message: '중복된 객체 ID ' + value })
      ids.add(value)
    }
    w.architecture.features.forEach((f, i) =>
      check(objectId(f, i), ['architecture', 'features', i, 'id']),
    )
    w.rocks?.forEach((f, i) => {
      check(f.id, ['rocks', i, 'id'])
      if (f.size[0] > f.size[1])
        ctx.addIssue({
          code: 'custom',
          path: ['rocks', i, 'size'],
          message: '최솟값이 최댓값을 초과합니다.',
        })
    })
  })
export function objectId(feature: { id?: string; kind: string }, index: number) {
  return feature.id ?? 'legacy-' + feature.kind + '-' + index
}
export type World = z.infer<typeof worldSchema>
export type Vec3 = z.infer<typeof vector>
export type Pose = z.infer<typeof pose>
export type Feature = z.infer<typeof feature>
// Native JSON.parse is authoritative. V8 sometimes reports a token without
// its offset. Only build a syntax tree on failure to locate it reliably.
function locate(source: string) {
  const errors: ParseError[] = []
  let tree: ReturnType<typeof parseTree>
  try {
    tree = parseTree(source, errors, { disallowComments: true, allowTrailingComma: false })
  } catch {
    // Extremely deep invalid input can exhaust a recursive parser.
  }
  return (path?: PropertyKey[]) => {
    const keys = path?.filter((key): key is string | number => typeof key !== 'symbol') ?? []
    let pos = errors.at(0)?.offset
    while (tree && path && pos === undefined) {
      pos = findNodeAtLocation(tree, keys)?.offset
      if (!keys.length) break
      keys.pop()
    }
    if (pos === undefined) return ''
    const left = source.slice(0, pos).split(/\r\n?|\n/)
    return left.length + '행 ' + (left.at(-1)!.length + 1) + '열 · '
  }
}

export function parseWorld(source: string): World {
  source = source.replace(/^\uFEFF/, '')
  let document: unknown
  try {
    document = JSON.parse(source)
  } catch {
    throw new SyntaxError('JSON ' + locate(source)() + '올바른 JSON 형식이 아닙니다.')
  }
  const result = worldSchema.safeParse(document, { error: z.locales.ko().localeError })
  if (!result.success) {
    const where = locate(source)
    throw new Error(
      result.error.issues
        .slice(0, 3)
        .map((i) => where(i.path) + i.path.join('.') + ' ' + i.message)
        .join('\n'),
    )
  }
  // Keep reading v1 files created before object IDs were introduced. Saving
  // once persists these IDs so later edits and reordering keep identity.
  result.data.architecture.features.forEach((f, i) => {
    f.id = objectId(f, i)
  })
  return result.data
}

export function serializeWorld(world: World) {
  return JSON.stringify(worldSchema.parse(world), null, 2) + '\n'
}
