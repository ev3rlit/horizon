import { limits, maxDetailSites, maxOutcrops, type Range } from './limits.js'
import { fps, frameIndex } from './shot.js'
import { findNodeAtLocation, parseTree, type ParseError } from 'jsonc-parser'
import { z } from 'zod'

const n = z.number()
const bounded = ({ whole, min, max }: Range) => (whole ? z.int() : n).min(min).max(max)
const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/, '영문자로 시작하는 48자 이내 식별자가 필요합니다.')
const meters = n.min(-50000).max(50000)
const vector = z.tuple([meters, meters, meters])
const location = z.tuple([bounded(limits.focus), bounded(limits.focus)])
const positive = bounded(limits.length)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const angle = bounded(limits.azimuth)
const pose = z.strictObject({ eye: vector, target: vector, fov: bounded(limits.fov) })
const feature = z.discriminatedUnion('kind', [
  z.strictObject({
    id: id.optional(),
    kind: z.literal('viaduct'),
    path: z.array(vector).min(2).max(32),
    width: positive,
    spans: bounded(limits.spans),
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
    segments: bounded(limits.segments),
  }),
  z.strictObject({
    id: id.optional(),
    kind: z.literal('spire'),
    repeat: z
      .strictObject({
        count: bounded(limits.repeatCount),
        spacing: positive,
        heading: angle,
        variation: bounded(limits.variation).default(0),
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
    seed: bounded(limits.seed),
    terrain: z.strictObject({
      profile: z.enum(['alpine', 'mesa', 'tundra', 'desert']),
      ledges: z
        .strictObject({
          face: z.enum(['ledge', 'crag', 'sandstone']),
          seed: bounded(limits.seed).optional(),
          pebbles: bounded(limits.pebbles).optional(),
          fields: z
            .array(
              z.strictObject({
                center: location,
                radius: n.min(2).max(2400),
                span: bounded(limits.ledgeSpan),
                count: z.int().min(1).max(4),
              }),
            )
            .min(1)
            .max(3),
        })
        .optional(),
      elevation: z
        .strictObject({
          id,
          focus: location.optional(),
          sampling: z.enum(['adaptive', 'grid']).optional(),
          skyline: z.boolean().optional(),
          surround: z.boolean().optional(),
          detailSites: z.array(location).max(maxDetailSites).optional(),
          detailLine: z
            .strictObject({ from: location, to: location, radius: bounded(limits.lineRadius) })
            .optional(),
          biome: z.enum(['grassland', 'sandstone', 'piedmont']).optional(),
          outcrops: z
            .array(
              z.strictObject({
                id,
                form: z.enum(['spine', 'mesa']),
                center: location,
                width: bounded(limits.outcropWidth),
                length: bounded(limits.outcropLength),
                rise: bounded(limits.outcropRise),
                heading: angle,
              }),
            )
            .max(maxOutcrops)
            .optional(),
          trail: z
            .strictObject({
              points: z.array(location).min(2).max(32),
              width: bounded(limits.trailWidth),
              depth: bounded(limits.trailDepth),
              gradeLimit: bounded(limits.trailGrade).optional(),
            })
            .optional(),
          datum: n.min(-1024).max(7168),
          grade: z.tuple([n.min(-100).max(100), n.min(-100).max(100)]),
          channelOffset: n.min(-16000).max(16000),
          channelDepth: n.min(0).max(40),
          ridgeDetail: bounded(limits.ridgeDetail).optional(),
          incision: bounded(limits.incision).optional(),
          jointing: bounded(limits.jointing).optional(),
          piedmont: z
            .strictObject({
              inset: z
                .strictObject({
                  center: location,
                  span: n.min(128).max(32000),
                  offset: n.min(-100).max(100),
                })
                .optional(),
              deformation: bounded(limits.deformation),
              gravelShare: bounded(limits.mineral),
              erosion: bounded(limits.erosion),
              runout: bounded(limits.runout),
              pebbles: bounded(limits.pebbles),
              scarps: z
                .array(
                  z.strictObject({
                    center: location,
                    radius: n.min(12).max(2400),
                    span: n.min(10).max(240),
                    count: z.int().min(1).max(4),
                  }),
                )
                .max(4)
                .optional(),
              basinLevel: bounded(limits.playaLevel),
              earth: color,
              contrast: bounded(limits.mineral),
              varnish: bounded(limits.mineral),
              cracks: bounded(limits.mineral),
            })
            .optional(),
          dunes: z
            .strictObject({
              height: bounded(limits.duneHeight),
              heading: angle,
              wavelength: bounded(limits.duneWavelength),
              bankHeight: bounded(limits.bankHeight).optional(),
              transport: z
                .strictObject({
                  rippleSpacing: bounded(limits.rippleSpacing),
                  rippleStrength: bounded(limits.rippleStrength),
                  deposition: bounded(limits.deposition),
                  saltation: bounded(limits.saltation),
                })
                .optional(),
              playaLevel: bounded(limits.playaLevel).optional(),
              sand: color,
            })
            .optional(),
        })
        .optional(),
      weathering: bounded(limits.weathering).optional(),
      cover: bounded(limits.cover).optional(),
      wetness: bounded(limits.wetness).optional(),
      relief: positive,
      frequency: positive,
      valley: positive,
      rock: color,
      high: color,
      snowLine: bounded(limits.snowLine),
      snowDrift: bounded(limits.snowDrift).optional(),
      strata: z
        .strictObject({
          tuff: color,
          oxide: color,
          heading: angle,
          dip: bounded(limits.dip),
          period: bounded(limits.period),
          strength: bounded(limits.mineral),
        })
        .optional(),
    }),
    water: z
      .strictObject({
        level: meters,
        color: color,
        ripples: bounded(limits.ripples).optional(),
        shoreDepth: bounded(limits.shoreDepth).optional(),
        current: z.strictObject({ heading: angle, speed: bounded(limits.currentSpeed) }).optional(),
        sediment: z.strictObject({ color, density: bounded(limits.sediment) }).optional(),
      })
      .nullable(),
    environment: z.strictObject({
      zenith: color,
      horizon: color,
      sun: color,
      lighting: z
        .strictObject({
          direct: bounded(limits.lightPower),
          sky: bounded(limits.lightPower),
          bounce: bounded(limits.lightPower),
        })
        .optional(),
      azimuth: angle,
      elevation: bounded(limits.elevation),
      haze: bounded(limits.haze),
      mist: z
        .strictObject({
          height: bounded(limits.mistHeight),
          radius: bounded(limits.mistRadius),
          density: bounded(limits.mistDensity),
        })
        .optional(),
      clouds: bounded(limits.clouds),
      skylight: z.enum(['overcast', 'cumulus', 'veiled', 'sunset']).optional(),
      cloudBase: bounded(limits.cloudBase).optional(),
      wind: bounded(limits.wind),
    }),
    architecture: z.strictObject({
      alloy: color,
      trim: color,
      signal: color,
      features: z.array(feature).max(32),
    }),
    groundCover: z
      .strictObject({
        density: bounded(limits.tuftDensity),
        height: bounded(limits.coverHeight),
      })
      .optional(),
    meadows: z
      .array(
        z.strictObject({
          id,
          family: z.enum(['sedge', 'cotton', 'fescue']),
          center: z.tuple([n.min(-16000).max(16000), n.min(-16000).max(16000)]),
          radius: bounded(limits.radius),
          count: bounded(limits.clumps),
          height: bounded(limits.bladeHeight),
          windwardThinning: bounded(limits.windwardThinning).optional(),
        }),
      )
      .max(4)
      .optional(),
    rocks: z
      .array(
        z.strictObject({
          id,
          center: z.tuple([n.min(-16000).max(16000), n.min(-16000).max(16000)]),
          radius: bounded(limits.radius),
          count: bounded(limits.stones),
          size: z.tuple([n.min(0.1).max(200), n.min(0.1).max(200)]),
        }),
      )
      .max(8)
      .optional(),
    camera,
    bookmarks: z
      .array(
        pose.extend({
          id,
          label: z.string().trim().min(1).max(60),
          reference: id.optional(),
          frame: z
            .int()
            .min(0)
            .max(3600 * fps),
        }),
      )
      .max(64)
      .optional(),
    render: z.strictObject({
      passes: z
        .strictObject({
          volume: z.boolean().optional(),
          atmosphere: z.boolean().optional(),
          shadows: z.boolean().optional(),
          contactShadows: z.boolean().optional(),
          reflections: z.boolean().optional(),
          scans: z.boolean().optional(),
        })
        .optional(),
      rockDetail: z.enum(['compact', 'full']).optional(),
      bloom: bounded(limits.bloom).default(0),
      terrainCells: bounded(limits.terrainCells).default(384),
      exposure: bounded(limits.exposure),
      resolution: bounded(limits.resolution),
    }),
  })
  .superRefine((w, ctx) => {
    const desert = w.terrain.profile === 'desert'
    const surveyed = desert || w.terrain.profile === 'tundra'
    if (surveyed && !w.terrain.elevation)
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation'],
        message: '툰드라와 사막 지형에는 표고 자료가 필요합니다.',
      })
    const terrain = w.terrain.elevation
    const volcanic =
      w.terrain.profile === 'alpine' || (w.terrain.profile === 'tundra' && !terrain?.dunes?.transport)
    const ledges = w.terrain.ledges
    if (ledges && !(ledges.face === 'sandstone' ? w.terrain.profile === 'mesa' : volcanic))
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'ledges', 'face'],
        message: '메사에는 사암을, 고산과 툰드라, 초원에는 화산암을 사용하세요.',
      })
    if (
      terrain?.dunes &&
      (terrain.dunes.transport || terrain.dunes.bankHeight != null) &&
      !desert &&
      terrain.biome !== 'sandstone' &&
      terrain.biome !== 'piedmont'
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'dunes'],
        message: '바람에 의한 퇴적과 비산은 내륙 사막이나 사암 지형에서 설정하세요.',
      })
    if (
      !!terrain?.piedmont !== (terrain?.biome === 'piedmont') ||
      (terrain?.piedmont && (w.terrain.profile !== 'tundra' || !terrain.dunes?.transport))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'piedmont'],
        message: '건조 산지는 piedmont 지표와 퇴적층, 바람에 의한 모래 이동 설정을 함께 지정하세요.',
      })
    const inset = terrain?.piedmont?.inset
    if (inset && inset.center.some((v) => Math.abs(v) + inset.span / 2 > 16000))
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'piedmont', 'inset'],
        message: '정밀 표고 범위를 중앙 32 km 안에 두세요.',
      })
    if (desert && !terrain?.dunes)
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'dunes'],
        message: '내륙 사막에는 사구 설정이 필요합니다.',
      })
    if (!desert && (terrain?.dunes?.playaLevel != null || w.terrain.weathering != null))
      ctx.addIssue({
        code: 'custom',
        path: ['terrain'],
        message: '마른 하상과 사막 풍화는 내륙 사막에서 설정하세요.',
      })
    if (
      desert &&
      terrain &&
      (terrain.biome ||
        terrain.jointing != null ||
        terrain.trail ||
        terrain.channelDepth ||
        terrain.channelOffset ||
        w.terrain.snowDrift != null ||
        w.terrain.strata ||
        w.terrain.cover != null ||
        w.terrain.wetness != null)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain'],
        message:
          '내륙 사막은 별도 지표와 길을 사용하지 않습니다. channelDepth와 channelOffset은 0으로 두고 incision으로 물길을 조절하세요.',
      })
    if (!terrain?.dunes && w.meadows?.some((m) => m.windwardThinning != null))
      ctx.addIssue({
        code: 'custom',
        path: ['meadows'],
        message: '풍상면 밀도는 사구 방위가 있는 지형에서 설정하세요.',
      })
    if (terrain?.outcrops?.length && terrain.sampling !== 'adaptive')
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'outcrops'],
        message: '암릉은 적응형 지형에서 배치할 수 있습니다.',
      })
    if (terrain?.skyline && terrain.sampling !== 'adaptive')
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'skyline'],
        message: '먼 능선은 적응형 지형에서 보강할 수 있습니다.',
      })
    if (terrain?.detailSites?.length && terrain.sampling !== 'adaptive')
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'detailSites'],
        message: '정밀 지점은 적응형 지형에서 설정하세요.',
      })
    if (w.groundCover && !terrain?.biome)
      ctx.addIssue({
        code: 'custom',
        path: ['groundCover'],
        message: '근경 들풀은 초지 또는 사암 지표에서 설정하세요.',
      })
    const trail = terrain?.trail
    if (trail) {
      if (!terrain.biome)
        ctx.addIssue({
          code: 'custom',
          path: ['terrain', 'elevation', 'biome'],
          message: '길을 그리려면 초지 또는 사암 지표를 선택하세요.',
        })
      const points = trail.points
      const path = ['terrain', 'elevation', 'trail', 'points']
      for (let i = 1; i < points.length; i++) {
        const [x, z] = points[i]
        const [u, v] = points[i - 1]
        if (Math.hypot(x - u, z - v) < 0.25)
          ctx.addIssue({
            code: 'custom',
            path: [...path, i],
            message: '이웃한 길의 점을 25 cm 이상 띄워 주세요.',
          })
      }
      const span = (axis: number) => {
        const values = points.map((p) => p[axis])
        return Math.max(...values) - Math.min(...values)
      }
      if (Math.max(span(0), span(1)) > Math.min(1024, 320 * trail.width))
        ctx.addIssue({
          code: 'custom',
          path,
          message: '길을 한 변 1,024 m 이내, 길 폭의 320배 이내에 놓아 주세요.',
        })
    }
    const line = terrain?.detailLine
    if (line) {
      if (terrain.sampling !== 'adaptive')
        ctx.addIssue({
          code: 'custom',
          path: ['terrain', 'elevation', 'detailLine'],
          message: '정밀 구간은 적응형 지형에서 설정하세요.',
        })
      if ((line.from[0] - line.to[0]) ** 2 + (line.from[1] - line.to[1]) ** 2 < 1)
        ctx.addIssue({
          code: 'custom',
          path: ['terrain', 'elevation', 'detailLine', 'to'],
          message: '정밀 구간의 두 끝은 1 m 이상 떨어져야 합니다.',
        })
    }
    if (w.environment.lighting && !terrain?.dunes?.transport && desert)
      ctx.addIssue({
        code: 'custom',
        path: ['environment', 'lighting'],
        message: '사막에서 직사광, 하늘광, 반사광을 조정하려면 모래 수송 설정이 필요합니다.',
      })
    if (w.environment.skylight && !surveyed)
      ctx.addIssue({
        code: 'custom',
        path: ['environment', 'skylight'],
        message: '상층운 선택은 툰드라와 사막 지형에서 지원합니다.',
      })
    if (w.environment.cloudBase != null && !surveyed)
      ctx.addIssue({
        code: 'custom',
        path: ['environment', 'cloudBase'],
        message: '구름층 높이는 툰드라와 사막 지형에서 지원합니다.',
      })
    if (w.environment.mist && !surveyed)
      ctx.addIssue({
        code: 'custom',
        path: ['environment', 'mist'],
        message: '층 안개 설정은 툰드라와 사막 지형에서 지원합니다.',
      })
    if (
      !surveyed &&
      (w.terrain.elevation ||
        w.terrain.cover != null ||
        w.terrain.strata ||
        w.terrain.snowDrift != null ||
        w.terrain.wetness != null ||
        w.water?.ripples != null ||
        w.water?.shoreDepth != null ||
        w.water?.current ||
        w.water?.sediment)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'profile'],
        message:
          '표고 자료, 암층, 적설 편향, 이끼, 젖음과 수면 세부 설정은 툰드라와 사막 지형에서 지원합니다.',
      })
    const ids = new Set<string>()
    function check(value: string, path: (string | number)[]) {
      if (ids.has(value)) ctx.addIssue({ code: 'custom', path, message: '중복된 객체 ID ' + value })
      ids.add(value)
    }
    w.architecture.features.forEach((f, i) =>
      check(objectId(f, i), ['architecture', 'features', i, 'id']),
    )
    w.meadows?.forEach((f, i) => check(f.id, ['meadows', i, 'id']))
    terrain?.outcrops?.forEach((f, i) => check(f.id, ['terrain', 'elevation', 'outcrops', i, 'id']))
    w.rocks?.forEach((f, i) => {
      check(f.id, ['rocks', i, 'id'])
      if (f.size[0] > f.size[1])
        ctx.addIssue({
          code: 'custom',
          path: ['rocks', i, 'size'],
          message: '최솟값이 최댓값을 초과합니다.',
        })
    })
    w.bookmarks?.forEach((mark, i) => {
      check(mark.id, ['bookmarks', i, 'id'])
      if (mark.frame > frameIndex(w.camera.at(-1)?.at ?? 0))
        ctx.addIssue({
          code: 'custom',
          path: ['bookmarks', i, 'frame'],
          message: '카메라 경로의 마지막 프레임을 초과했습니다.',
        })
      if (Math.hypot(...mark.eye.map((x, k) => x - mark.target[k])) < 0.01)
        ctx.addIssue({
          code: 'custom',
          path: ['bookmarks', i, 'target'],
          message: '카메라와 주시점은 1 cm 이상 떨어져야 합니다.',
        })
    })
  })
export function objectId(feature: { id?: string; kind: string }, index: number) {
  return feature.id ?? 'legacy-' + feature.kind + '-' + index
}
export type World = z.infer<typeof worldSchema>
export type Bookmark = NonNullable<World['bookmarks']>[number]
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
