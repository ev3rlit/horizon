import { projectionSchema } from './projection.js'
import { limits, maxDetailSites, type Range } from './limits.js'
import { fps, frameIndex } from './shot.js'
import { findNodeAtLocation, parseTree, type ParseError } from 'jsonc-parser'
import { z } from 'zod'
import { checkPlayback, simulationSchema } from './composition/frame.js'
import { checkGameTree, gameTable } from './composition/game-tree.js'
import { walkData } from './declarations.js'

const n = z.number()
const bounded = ({ whole, min, max }: Range) => (whole ? z.int() : n).min(min).max(max)
const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/, '영문자로 시작하는 48자 이내 식별자가 필요합니다.')
const meters = n.min(-50000).max(50000)
const vector = z.tuple([meters, meters, meters])
const extinction = bounded(limits.extinction)
const location = z.tuple([bounded(limits.focus), bounded(limits.focus)])
const positive = bounded(limits.length)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const angle = bounded(limits.azimuth)
const scanPlacement = z.strictObject({
  position: vector,
  yaw: angle.default(0),
  pitch: n.min(-90).max(90).optional(),
  roll: n.min(-90).max(90).optional(),
  embed: n.min(0).max(2).optional(),
  scale: n.min(0.01).max(100).default(1),
})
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
    simulation: simulationSchema.optional(),
    terrain: z.strictObject({
      profile: z.enum(['alpine', 'mesa', 'tundra', 'desert', 'coast']),
      elevation: z
        .strictObject({
          id,
          focus: location.optional(),
          sampling: z.enum(['adaptive', 'grid']).optional(),
          surround: z.boolean().optional(),
          detailSites: z.array(location).max(maxDetailSites).optional(),
          detailLine: z
            .strictObject({ from: location, to: location, radius: bounded(limits.lineRadius) })
            .optional(),
          datum: n.min(-1024).max(7168),
          grade: z.tuple([n.min(-100).max(100), n.min(-100).max(100)]),
          channelOffset: n.min(-16000).max(16000),
          channelDepth: n.min(0).max(40),
          ridgeDetail: bounded(limits.ridgeDetail).optional(),
          incision: bounded(limits.incision).optional(),
          gullyDepth: bounded(limits.gullyDepth).optional(),
          alpine: z
            .strictObject({
              fracture: bounded(limits.fracture),
              moraines: z
                .array(
                  z.strictObject({
                    from: vector,
                    to: vector,
                    width: n.min(8).max(1000),
                  }),
                )
                .max(12)
                .optional(),
              trail: z
                .strictObject({
                  width: n.min(0.45).max(6),
                  points: z.array(vector).min(2).max(48),
                })
                .optional(),
              woodland: z
                .strictObject({
                  timberline: meters,
                  glades: z
                    .array(z.strictObject({ center: location, radius: positive }))
                    .max(12)
                    .optional(),
                })
                .optional(),
              grassHeight: bounded(limits.grassHeight).optional(),
              turfDepth: bounded(limits.turfDepth).optional(),
              bench: z
                .strictObject({
                  radius: n.min(8).max(2000),
                  level: meters,
                  slope: z.tuple([n.min(-1).max(1), n.min(-1).max(1)]),
                  course: z.strictObject({ heading: angle, width: n.min(1).max(400) }).optional(),
                })
                .optional(),
            })
            .optional(),
          dunes: z
            .strictObject({
              height: bounded(limits.duneHeight),
              heading: angle,
              wavelength: bounded(limits.duneWavelength),
              sand: color,
              playaLevel: bounded(limits.playaLevel).optional(),
            })
            .optional(),
        })
        .optional(),
      cover: bounded(limits.cover).optional(),
      materialLayers: z
        .strictObject({
          rock: bounded(limits.layerStrength).optional(),
          gravel: bounded(limits.layerStrength).optional(),
          sand: bounded(limits.layerStrength).optional(),
          lichen: bounded(limits.layerStrength).optional(),
          detail: bounded(limits.layerStrength).optional(),
          height: bounded(limits.gravelHeight).optional(),
        })
        .optional(),
      wetness: bounded(limits.wetness).optional(),
      weathering: bounded(limits.weathering).optional(),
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
        windFetch: positive.optional(),
        shoreDepth: bounded(limits.shoreDepth).optional(),
        extinction: z.tuple([extinction, extinction, extinction]).optional(),
        current: z.strictObject({ heading: angle, speed: bounded(limits.currentSpeed) }).optional(),
        sediment: z.strictObject({ color, density: bounded(limits.sediment) }).optional(),
      })
      .nullable(),
    environment: z.strictObject({
      zenith: color,
      horizon: color,
      sun: color,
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
      cloudBase: bounded(limits.cloudBase).optional(),
      wind: bounded(limits.wind),
    }),
    architecture: z.strictObject({
      alloy: color,
      trim: color,
      signal: color,
      features: z.array(feature).max(32),
    }),
    meadows: z
      .array(
        z.strictObject({
          id,
          family: z.enum(['sedge', 'cotton']),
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
          talusBias: bounded(limits.talusBias).optional(),
          shoreBias: bounded(limits.shoreBias).optional(),
          size: z.tuple([n.min(0.1).max(200), n.min(0.1).max(200)]),
        }),
      )
      .max(8)
      .optional(),
    camera,
    projection: projectionSchema.optional(),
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
      coast: z.strictObject({
        outcrops: z.boolean().optional(),
        shingle: z.boolean().optional(),
        surf: z.boolean().optional(),
        sunlight: z.boolean().optional(),
        surfaces: z.enum(['scan', 'low', 'clay']).optional(),
        geometry: z.enum(['stream', 'fixed', 'full']).optional(),
      }).optional(),
      passes: z
        .strictObject({
          grassCache: z.boolean().optional(),
          grassCulling: z.boolean().optional(),
          grassReflection: z.boolean().optional(),
          mirrorSkyFit: z.boolean().optional(),
          grassBlades: z.boolean().optional(),
          grassStands: z.boolean().optional(),
          grassColonies: z.boolean().optional(),
          grassFolds: z.boolean().optional(),
          grassTransmission: z.boolean().optional(),
          grassDry: z.boolean().optional(),
          grassLitter: z.boolean().optional(),
          grassCurves: z.boolean().optional(),
          grassClumps: z.boolean().optional(),
          grassSubstrate: z.boolean().optional(),
          grassFringe: z.boolean().optional(),
          grassCanopy: z.boolean().optional(),
          turfRelief: z.boolean().optional(),
          turfFibres: z.boolean().optional(),
          turfTrace: z.boolean().optional(),
          turfShoots: z.boolean().optional(),
          turfShadows: z.boolean().optional(),
          turfTiling: z.boolean().optional(),
          turfCompute: z.boolean().optional(),
          mistCulling: z.boolean().optional(),
          weatherCache: z.boolean().optional(),
          cloudOcclusion: z.boolean().optional(),
          cloudDetail: z.boolean().optional(),
          rockFissures: z.boolean().optional(),
          compactAlpine: z.boolean().optional(),
          alpineClay: z.boolean().optional(),
          terrainCulling: z.boolean().optional(),
          volume: z.boolean().optional(),
          atmosphere: z.boolean().optional(),
          shadows: z.boolean().optional(),
          contactShadows: z.boolean().optional(),
          reflections: z.boolean().optional(),
          waterRefraction: z.boolean().optional(),
          riverFlow: z.boolean().optional(),
          rockBRDF: z.boolean().optional(),
          layeredMaterials: z.boolean().optional(),
          gravelRelief: z.boolean().optional(),
        })
        .optional(),
      bloom: bounded(limits.bloom).default(0),
      terrainCells: bounded(limits.terrainCells).default(384),
      exposure: bounded(limits.exposure),
      resolution: bounded(limits.resolution),
      rockPixelError: bounded(limits.rockPixelError).optional(),
      materialStreaming: z.union([
        z.literal(false),
        z.strictObject({ budgetMiB: z.int().min(1).max(16384).optional() }),
      ]).optional(),
      virtualGeometry: z
        .strictObject({
          textureBudgetMiB: z.int().min(6).max(16384).optional(),
          pages: z.int().min(0).max(512).default(256),
          reads: z.int().min(1).max(32).default(12),
          raster: z.enum(['standard', 'hardware', 'hybrid', 'direct']).default('hardware'),
          micro: z
            .strictObject({
              rocks: z.int().min(1).max(12).default(5),
              triangles: z.int().min(0).max(2000000).default(512000),
              pixelError: n.min(0.1).max(16).default(1.35),
              amplitude: n.min(0).max(0.018).default(0.009),
            })
            .optional(),
          terrain: z
            .strictObject({
              pages: z.int().min(0).max(4096).default(512),
              uploads: z.int().min(1).max(4096).default(32),
              pixelError: n.min(0).max(64).default(1),
            })
            .optional(),
          scans: z
            .strictObject({
              pages: z.int().min(0).max(4096).default(1024),
              pixelError: n.min(0).max(16).optional(),
              culling: z.boolean().optional(),
              indexed: z.boolean().optional(),
              multiscale: z.union([z.boolean(), z.literal('auto'), z.literal('predictive')]).optional(),
              fallbackLevel: z.int().min(0).max(64).optional(),
              coastal_cliff_04: scanPlacement.optional(),
              coast_land_rocks_02: scanPlacement.optional(),
            })
            .optional(),
          occlusion: z.boolean().default(true),
          debug: z.boolean().default(false),
        })
        .optional(),
    }),
  })
  .superRefine((w, ctx) => {
    if (w.simulation) {
      const duration = w.camera.at(-1)?.at ?? 0
      try {
        checkPlayback(w.simulation, duration)
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['simulation', 'game'], message: (error as Error).message })
      }
      for (const [i, cue] of (w.simulation.inputs ?? []).entries())
        if (cue.at > duration)
          ctx.addIssue({
            code: 'custom',
            path: ['simulation', 'inputs', i, 'at'],
            message: '카메라 경로의 종료 시각을 초과했습니다.',
          })
    }
    const coast = w.terrain.profile === 'coast'
    const desert = w.terrain.profile === 'desert'
    const surveyed = desert || w.terrain.profile === 'tundra'
    if (surveyed && !w.terrain.elevation)
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation'],
        message: '툰드라와 사막 지형에는 표고 자료가 필요합니다.',
      })
    const terrain = w.terrain.elevation
    const alpine = terrain?.alpine
    if (w.render.passes?.grassColonies && alpine?.turfDepth === undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'passes', 'grassColonies'],
        message: '잔디 군락은 이끼층이 있는 산악 지형에서 지원합니다.',
      })
    if (coast && (w.rocks?.length || w.meadows?.length))
      ctx.addIssue({code:'custom',path:['terrain','profile'],message:'해식 협곡은 전용 암반과 자갈 퇴적 분포를 사용합니다.'})
    if (coast && !w.water)
      ctx.addIssue({code:'custom',path:['water'],message:'해식 협곡에는 해수면이 필요합니다.'})
    if (!coast && w.render.coast)
      ctx.addIssue({code:'custom',path:['render','coast'],message:'해안 렌더링 설정은 해식 협곡에서 지원합니다.'})
    const virtual = w.render.virtualGeometry
    if (w.render.materialStreaming && w.render.materialStreaming.budgetMiB !== undefined &&
        w.render.materialStreaming.budgetMiB <= (virtual?.textureBudgetMiB ?? 0))
      ctx.addIssue({code:'custom',path:['render','materialStreaming','budgetMiB'],message:'전체 재질 예산은 스캔 전용 예산보다 커야 합니다.'})
    if (virtual?.textureBudgetMiB !== undefined && !coast &&
        (virtual.scans?.multiscale !== 'predictive' || virtual.textureBudgetMiB < (w.render.passes?.compactAlpine ? 30 : 46)))
      ctx.addIssue({code:'custom',path:['render','virtualGeometry','textureBudgetMiB'],message:'산악 스캔은 예측 재질과 기본 맵 예산(소형 30MiB, 일반 46MiB 이상)이 필요합니다.'})
    if (coast && virtual && (virtual.raster !== 'direct' || virtual.terrain || virtual.scans || virtual.micro || virtual.occlusion))
      ctx.addIssue({code:'custom',path:['render','virtualGeometry'],message:'해안 암반은 direct 렌더링과 주 시점 및 반사 시점의 절두체 컬링을 사용합니다. occlusion은 꺼 주세요.'})
    if (w.render.rockPixelError !== undefined && !alpine && !coast)
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'rockPixelError'],
        message: '화면 오차에 따른 암석 정밀도는 산악 지형에서 지원합니다.',
      })
    if (
      w.render.virtualGeometry &&
      ((!coast && (!alpine || !w.rocks?.length)) || w.render.rockPixelError === undefined)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'virtualGeometry'],
        message: '가상화 지오메트리에는 산악 지형, 바위와 rockPixelError가 필요합니다.',
      })
    for (const pass of [
      'cloudOcclusion',
      'cloudDetail',
      'rockFissures',
      'compactAlpine',
      'alpineClay',
    ] as const)
      if (w.render.passes?.[pass] && !alpine)
        ctx.addIssue({
          code: 'custom',
          path: ['render', 'passes', pass],
          message: '이 렌더링 옵션은 산악 지형에서 지원합니다.',
        })
    if (w.water?.windFetch && !alpine)
      ctx.addIssue({
        code: 'custom',
        path: ['water', 'windFetch'],
        message: '호수의 바람 파도는 산악 지형에서 지원합니다.',
      })
    if (w.water?.extinction && !alpine && !coast)
      ctx.addIssue({
        code: 'custom',
        path: ['water', 'extinction'],
        message: '수중 RGB 감쇠 계수는 산악 하천에서 지원합니다.',
      })
    if ((w.render.passes?.gravelRelief || w.terrain.materialLayers) && !alpine)
      ctx.addIssue({
        code: 'custom',
        path: w.terrain.materialLayers
          ? ['terrain', 'materialLayers']
          : ['render', 'passes', 'gravelRelief'],
        message: '지표 레이어와 입체 자갈에는 산악 지형이 필요합니다.',
      })
    if (w.render.passes?.layeredMaterials && !alpine)
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'passes', 'layeredMaterials'],
        message: '다층 지표 재질에는 산악 지형이 필요합니다.',
      })
    if (w.render.passes?.rockBRDF && !alpine)
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'passes', 'rockBRDF'],
        message: 'GGX 암석 재질에는 산악 지형이 필요합니다.',
      })
    if (w.render.passes?.riverFlow && (!alpine?.bench?.course || w.water?.shoreDepth === undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'passes', 'riverFlow'],
        message: '하천 흐름에는 산악 지형의 물길과 물가 깊이 설정이 필요합니다.',
      })
    if (w.render.passes?.waterRefraction && !alpine && !coast)
      ctx.addIssue({
        code: 'custom',
        path: ['render', 'passes', 'waterRefraction'],
        message: '강물 굴절은 산악 지형에서 지원합니다.',
      })
    if (alpine && (w.terrain.profile !== 'tundra' || terrain.dunes))
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'alpine'],
        message: '산악 지형은 사구가 없는 툰드라에서 사용하세요.',
      })
    if (
      alpine?.bench &&
      (!terrain?.focus || (alpine.bench.course && (!w.water || !terrain.channelDepth)))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'alpine', 'bench'],
        message: '산악 단구에는 초점이 필요합니다. 하천에는 수면과 양수인 하상 깊이를 설정하세요.',
      })
    if (desert && !terrain?.dunes)
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'dunes'],
        message: '사막 지형에는 사구 높이, 방향, 파장과 모래색이 필요합니다.',
      })
    if (!desert && terrain?.dunes?.playaLevel !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'dunes', 'playaLevel'],
        message: '마른 하상은 사막 지형에서 설정하세요.',
      })
    if (desert && terrain?.gullyDepth !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'gullyDepth'],
        message: '사면 침식골은 툰드라 지형에서 사용하세요.',
      })
    if (desert && terrain && (terrain.channelDepth !== 0 || terrain.channelOffset !== 0))
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation'],
        message: '사막 지형의 channelDepth와 channelOffset은 0으로 두고 물길은 incision으로 조절하세요.',
      })
    if (
      desert &&
      (w.terrain.snowDrift != null ||
        w.terrain.strata ||
        w.terrain.cover != null ||
        w.terrain.wetness != null)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'profile'],
        message: '암층, 적설 편향, 이끼와 젖음 설정은 툰드라 지형에서 사용하세요.',
      })
    if (terrain?.detailSites?.length && terrain.sampling !== 'adaptive')
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'elevation', 'detailSites'],
        message: '정밀 지점은 적응형 지형에서 설정하세요.',
      })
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
    if (w.environment.cloudBase != null && !surveyed)
      ctx.addIssue({
        code: 'custom',
        path: ['environment', 'cloudBase'],
        message: '구름층 높이 설정은 툰드라와 사막에서 지원합니다.',
      })
    if (w.environment.mist && !surveyed)
      ctx.addIssue({
        code: 'custom',
        path: ['environment', 'mist'],
        message: '층 안개 설정은 툰드라와 사막에서 지원합니다.',
      })
    if (
      !surveyed &&
      (w.terrain.elevation ||
        w.terrain.weathering != null ||
        w.terrain.cover != null ||
        w.terrain.strata ||
        w.terrain.snowDrift != null ||
        w.terrain.wetness != null ||
        (!coast && (w.water?.ripples != null || w.water?.shoreDepth != null)) ||
        w.water?.current ||
        w.water?.sediment)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['terrain', 'profile'],
        message:
          '표고 자료와 풍화 설정은 툰드라와 사막에서 지원합니다. 암층, 적설 편향, 이끼, 젖음은 툰드라 전용입니다.',
      })
    const ids = new Set<string>()
    function check(value: string, path: (string | number)[]) {
      if (ids.has(value)) ctx.addIssue({ code: 'custom', path, message: '중복된 객체 ID ' + value })
      ids.add(value)
    }
    w.architecture.features.forEach((f, i) =>
      check(objectId(f, i), ['architecture', 'features', i, 'id']),
    )
    w.meadows?.forEach((f, i) => {
      check(f.id, ['meadows', i, 'id'])
      if (f.windwardThinning !== undefined && !terrain?.dunes)
        ctx.addIssue({
          code: 'custom',
          path: ['meadows', i, 'windwardThinning'],
          message: '풍상면 밀도 감소에는 사구의 바람 방향이 필요합니다.',
        })
    })
    w.rocks?.forEach((f, i) => {
      check(f.id, ['rocks', i, 'id'])
      if (f.shoreBias !== undefined && !w.water)
        ctx.addIssue({
          code: 'custom',
          path: ['rocks', i, 'shoreBias'],
          message: '물가 퇴적 편향에는 수면 높이가 필요합니다.',
        })
      if (f.talusBias !== undefined && w.terrain.weathering === undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['rocks', i, 'talusBias'],
          message: '너덜 퇴적 편향은 terrain.weathering이 있는 표고 월드에서 사용하세요.',
        })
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
  if (document && typeof document === 'object' && 'simulation' in document) checkGameTree(document.simulation)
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
  return identify(result.data)
}

export function defineWorld(document: unknown): World {
  walkData(document, { table: gameTable, independent: (path) => path.length === 1 && path[0] === 'simulation' })
  return identify(worldSchema.parse(document))
}

function identify(world: World) {
  // Keep reading v1 files created before object IDs were introduced. Saving
  // once persists these IDs so later edits and reordering keep identity.
  world.architecture.features.forEach((f, i) => {
    f.id = objectId(f, i)
  })
  return world
}

export function serializeWorld(world: World) {
  return JSON.stringify(worldSchema.parse(world), null, 2) + '\n'
}
