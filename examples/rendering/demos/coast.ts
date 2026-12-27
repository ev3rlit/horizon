import {
  fields,
  waterBodies,
  rasterFeature,
  temporalResolve,
  ambientOcclusion,
  geometry,
  swell,
  sampleRaster,
  windSea,
  spectralWaves,
  waterMesh,
  foamPattern,
  waterShading,
} from '@everlight/rendering/features'
import { materialLattice } from '@everlight/rendering/material'
import { inlet, currents, levelAt, estuaryLevel } from './inlet/ridge'
import { ground, basalt } from './inlet/ground'
import { render } from '@everlight/rendering'
import { basinMirror } from './inlet/mirror'
import { talus } from './inlet/talus'
export { inlet } from './inlet/ridge'
import { lookAt } from '@everlight/rendering/host'
import { waterScene } from '../water/stage'
import { shoreInput } from '../water/shore'
import type { Demo, Vec3 } from './spec'
import { aim, angles, motion } from './walk'

const actions = [
  '능선',
  '갈림 물길',
  '모래톱',
  '물가 걷기',
  '파고 변경',
  '시간대 변경',
  '건조 / 초지',
  '자동 이동',
  '해질녘 물가',
]
export const coast: Demo = {
  id: 8,
  navigation: 'scene',
  title: '산맥에서 물가까지',
  subtitle: '산등성이에서 두 물길을 확인하고 빙하만까지 걸어가세요.',
  actions,
  hint: 'W·S로 전진과 후진, A·D로 옆걸음',
  create() {
    const heights = inlet(),
      flow = currents()
    const height = (x: number, z: number) => sampleRaster(heights, x, z, { filter: 'cubic' })
    const scree = talus(height)
    let wet = true,
      wind = false,
      late = false,
      z = 298,
      x = 0,
      auto = false
    const scene = () => {
      const bed = ground(wet)
      const base = waterScene({
        ...shoreInput(false),
        id: 'estuary',
        ground: { heights, material: bed, rasters: { estuaryFlow: flow } },
        environment: { 'weather.cloudCoverage': 0.28, 'weather.wind': [6, 0, 3] },
        air: { mie: [0.000063, 0.000095, 0.00014], mieHeight: 370, range: 18000, mieForward: 0.69 },
        compensation: 0.32,
        shadows: 2950,
        sun: { elevation: late ? 8 : 25, azimuth: late ? 222 : 169 },
        water: [
          rasterFeature('estuaryFlow', {
            size: [flow.columns, flow.rows],
            channels: 2,
            precision: 'half',
            meaning: 'Along-channel flow in metres per second.',
          }),
          waterBodies(
            { range: [0, levelAt(512)], fastest: 2.5 },
            {
              level: estuaryLevel,
              aeration: fields.multiply(
                fields.smooth(
                  fields.subtract(estuaryLevel, fields.slot('terrain.height')),
                  wind ? 1.3 : 0.8,
                  0.05,
                ),
                fields.clamp(
                  fields.add(
                    wind ? 0.41 : 0.21,
                    fields.multiply(fields.fbm({ size: 6, octaves: 3, seed: 32 }), 0.32),
                  ),
                ),
              ),
              flow: fields.raster('estuaryFlow', { width: 2 }),
              agitation: fields.mix(1, 0.28, fields.smooth(fields.coordinate('z'), -65, 55)),
            },
          ),
          spectralWaves({
            systems: [
              windSea({ wind: [wind ? 8 : 3.2, 1], fetch: 18000 }),
              swell({ height: wind ? 0.77 : 0.28, period: 7, toward: [-0.3, 1] }),
            ],
          }),
          waterMesh(),
          foamPattern(),
          waterShading({
            absorption: [0.49, 0.085, 0.113],
            scattering: [0.14, 0.55, 0.62],
            forward: 0.74,
          }),
        ],
      })
      return {
        ...base,
        world: { ...base.world, ...scree },
        document: render.define(
          'glacialShelf',
          base.document,
          render.override(geometry({ occlusion: true })),
          basalt,
          materialLattice(bed),
          ambientOcclusion({ samples: 10, radiusM: 2.4 }),
          render.remove('water.mirror', 'feature'),
          basinMirror,
          render.remove('resolve.bilinear', 'feature'),
          temporalResolve(),
        ),
      }
    }
    let base: ReturnType<typeof scene> | undefined,
      entries = 0,
      inside = false
    let facing: ReturnType<typeof angles> | undefined
    let walking = false
    return (input) => {
      const { dt, keys, action } = input
      const i = actions.indexOf(action ?? '')
      const preset = i === 8 || (i >= 0 && i <= 3)
      if (preset || i === 7 || keys.has('KeyK')) facing = undefined
      if (preset || i === 7) walking = false
      if (i >= 0 && i <= 3) {
        z = [298, 198, 23, -5][i]
        x = 0
        auto = false
      }
      if (i === 4) wind = !wind
      if (i === 5) late = !late
      if (i === 6) wet = !wet
      if (i === 8) {
        z = -5
        x = 0
        wind = true
        late = true
        auto = false
      }
      if (!base || i === 8 || (i >= 4 && i <= 6)) base = scene()
      if (i === 7) {
        auto = !auto
        if (z < 12) {
          z = 298
          x = 0
        }
      }
      // Keep the authored flyover until a movement key takes us down to eye level.
      const control = motion(input, 2.8)
      const descend = control.moving && !walking && z > 28
      const shot = (eye: Vec3): Vec3 => {
        const t = Math.min(1, Math.max(0, (z - 15) / 248))
        return [
          x - 85 * (0.41 - 0.06 * t),
          eye[1] + 85 * (0.042 - 0.204 * t - 0.17 * Math.max(0, 1 - Math.abs(z - 22) / 22)),
          z - 85,
        ]
      }
      if (control.moving || control.turning) {
        const origin: Vec3 = [x, 0, z]
        facing = control.turn(facing ?? angles(origin, shot(origin)))
        auto = false
      }
      if (control.moving && facing) {
        walking = true
        const [dx, , dz] = control.move(facing)
        x = Math.max(-230, Math.min(230, x + dx))
        z = Math.max(-30, Math.min(300, z + dz))
      } else if (auto) {
        z -= dt * Math.max(3, Math.min(30, (z + 8) * 0.25))
        if (z <= -12) auto = false
      }
      const floor = height(x, z)
      const level = levelAt(z)
      if (floor <= level && !inside) entries++
      inside = floor <= level
      const rise = walking ? 0 : Math.max(0, z - 28) * 0.1
      const eye: Vec3 = [x, Math.max(level, floor) + 1.67 + rise, z]
      const target = facing ? aim(eye, facing) : shot(eye)
      return {
        eye,
        target,
        cut: preset || descend || (i === 7 && z > 290),
        instances: [],
        surfaces: [],
        scene: {
          ...base,
          camera: { ...base.camera, position: eye, rotation: lookAt(eye, target), fov: 0.88 },
        },
        metrics: {
          지면: floor.toFixed(2) + ' m',
          수위: level.toFixed(2) + ' m',
          입수: entries + '회',
          풍속: wind ? '8 m/s' : '3.2 m/s',
          시각: late ? '해질녘' : '낮',
          사면: wet ? '초지' : '건조',
        },
        note: inside
          ? '수면 아래 지면 · 파고와 무관하게 평균 수위로 판정'
          : '지면 위 · 파도는 입수 횟수에 영향을 주지 않습니다.',
      }
    }
  },
}
