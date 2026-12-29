import { floorSlot, groundInputs } from './ground'
import { render } from '../../../packages/rendering/src'
import {
  sceneHost,
  latheMesh,
  validateWorld,
  createRenderer,
  type RenderWorld,
  type Surface,
  type ReflectionProbe,
} from '../../../packages/rendering/src/host'
import {
  ambientOcclusion,
  layeredGlass,
  reflectionProbes,
  skyBackground,
  shadowHost,
  probeHost,
  temporalResolve,
  toneMapping,
  colorGrading,
  defineMaterial,
} from '../../../packages/rendering/src/features'
import { surface, shading, slope, field, point } from '../../../packages/rendering/src/features/material'
import type { Device } from '../../../packages/rendering/src/device/types'
import type { ArtifactInstance, ModelArtifact } from '../../../packages/engine/src/modeling'
import { studio, documentFor } from './scene'
import { boundFinish } from './binding'
import type { State, Car } from './parts'
import { skyInput, skyHost, type Environment } from './environment'
import type { Studio } from './camera'
import { paint, treatments } from './paint'

export type Stage = 'light' | 'material' | 'grain' | 'photo'
const basic = surface.standard()
const both = { doubleSided: true }
const coat = surface.with(basic, { shading: shading.clearCoat(field.extra(0), field.extra(1)) })
const ground = surface.with(basic, { occlusion: field.slot('rally.ground') })
function materials(detail: boolean) {
  const at = point.object()
  const peel = field.fbm({ at: point.object({ shared: true }), size: 0.0035, seed: 42, octaves: 3 })
  const particles = field.cells({ at, size: 0.00038, seed: 42 })
  const lacquer = surface.detail(
    surface.with(coat, {
      roughness: field.clamp(
        field.add(surface.roughness(coat), field.multiply(field.add(particles.random(), -0.5), 0.07)),
      ),
    }),
    slope.over(slope.of(peel, 0.000014), slope.of(particles.facet(), 0.0000025)),
  )
  const brushed = surface.with(basic, { shading: shading.anisotropic(2 / 3, 'u') })
  const grain = (size: number, depth: number, stretch: number, seed: number, from = basic) => {
    const q = point.stretch(at, [stretch, 1, 1])
    const noise = field.fbm({ at: q, size, octaves: 3, seed })
    const pores = field.cells({ at: q, size: size * 0.5, seed })
    const grain = field.add(field.multiply(pores.distance, 0.35), field.multiply(noise, 0.65))
    const roughness = field.clamp(
      field.add(surface.roughness(from), field.multiply(field.add(grain, -0.45), 0.18)),
      0.06,
      0.98,
    )
    return detail ? surface.detail(surface.with(from, { roughness }), slope.of(grain, depth)) : from
  }
  return [
    render.remove('coat', 'material'),
    defineMaterial('coat', detail ? lacquer : coat, both),
    defineMaterial('hide', grain(0.0024, 0.00018, 0.64, 42), both),
    defineMaterial('compound', grain(0.0014, 0.000065, 0.97, 42), both),
    defineMaterial('machined', grain(0.00085, 0.000011, 0.12, 42, brushed), both),
    defineMaterial('slate', grain(0.052, 0.00092, 0.91, 42, ground), both),
  ] as const
}

export function photoDocument(
  style: Studio,
  env: Environment,
  stage: Stage = 'photo',
  inspect = false,
  footprint = floorSlot,
) {
  const old = documentFor(style)
  const sky =
    style === 'stripes'
      ? []
      : [
          render.remove('garage.sky', 'feature'),
          render.remove('sky.background', 'feature'),
          skyInput(env),
          skyBackground({ sun: false }),
        ]
  const probe =
    style === 'studio'
      ? [
          reflectionProbes({
            count: 1,
            size: 64,
            samples: 32,
            faces: 2,
            bounces: 2,
            irradiance: true,
            always: false,
          }),
        ]
      : []
  return render.define(
    'RallyPhoto' + style,
    old,
    ...sky,
    ...probe,
    footprint,
    defineMaterial('pavement', ground, both),
    ambientOcclusion({ radiusM: 0.5, biasM: 0.01, samples: 12 }),
    ...(inspect ? [render.remove('glass', 'feature'), layeredGlass({ inspect: true })] : []),
    ...(stage === 'light' ? [] : materials(stage !== 'material')),
    ...(stage === 'photo'
      ? [
          render.remove('resolve.bilinear', 'feature'),
          temporalResolve({
            frames: 32,
            movingFrames: 2,
            clip: 1.25,
            thin: true,
            limitMovingHighlights: true,
            rejectDivergentHistory: true,
          }),
          render.remove('toneMapping.simple', 'feature'),
          colorGrading({ temperature: 6500, exposure: 0, tint: 0, saturation: 1 }),
          toneMapping({ table: 0, dither: !inspect }),
        ]
      : []),
  )
}
const probes: ReflectionProbe[] = [
  { id: 'studio', position: [3, 1.4, 2.8], minimum: [-5, 0, -5], maximum: [5, 4, 5], fade: 5 },
]
// A seamless floor and return. Normals follow the inside of the cyclorama.
export const cove = latheMesh('slab', {
  segments: 128,
  points: [
    // Highest top-edge ray of the 600-frame drive reaches 8.85 m on this cylinder.
    [28, 9.25],
    ...Array.from({ length: 25 }, (_, j): [number, number] => [
      25 + 3 * Math.cos((j * Math.PI) / 48),
      3 - 3 * Math.sin((j * Math.PI) / 48),
    ]),
    [0, 0],
  ],
})
// The two existing forward beams illuminate the road. A separate, short-range
// source inside each housing directs light backwards into its actual reflector.
// Keep the bulb origins in the assembly, including the old model's different seat.
function reflectors(a: ModelArtifact): RenderWorld['lights'] {
  const bulbs = a.instances.filter(
    (i) => i.id.endsWith('Bulb') && (i.material === 'bulb' || i.material === 'amber'),
  )
  return bulbs.map(({ id, matrix: m, material }) => {
    const fog = material === 'amber'
    return {
      id: 'filament' + id,
      kind: 'spot',
      position: [m[9], m[10], m[11]],
      color: fog ? [1, 0.52, 0.18] : [1, 0.83, 0.55],
      direction: [0, 0, -1],
      radius: fog ? 0.006 : 0.012,
      candela: fog ? 14 : 65,
      inner: 1.32,
      outer: 1.55,
      range: fog ? 0.062 : 0.124,
    }
  })
}

function intern<T extends { id: string }>(table: Map<string, [string, T]>, row: T) {
  const key = JSON.stringify(row),
    last = table.get(row.id)
  if (last && last[0] === key) return last[1]
  table.set(row.id, [key, row])
  return row
}
export function photoWorld(env: Environment, stage: Stage = 'photo') {
  const make = studio(),
    place = photoSet(env, stage)
  return (
    car: Car,
    artifact: ModelArtifact,
    state: State,
    style: Studio,
    control = false,
  ): RenderWorld => {
    const bound = control ? undefined : boundFinish(car)
    const resolve = (i: ArtifactInstance, s: State) => {
      const p = bound ? bound.paint(i, s) : paint(i, s)
      if (stage === 'light') return p
      const program = treatments[i.material!]
      return program ? { ...p, program } : p
    }
    const world = make(artifact, state, style, resolve)
    return place(
      world,
      style,
      groundInputs(state, control),
      state.lit && !control ? reflectors(artifact) : [],
    )
  }
}

/** Keep the environment, floor, key, probes and exposure fixed as the vehicle changes. */
export function photoSet(env: Environment, stage: Stage = 'photo') {
  const paints = new Map<string, [string, Surface]>(),
    lights = new Map<string, [string, RenderWorld['lights'][number]]>()
  return (
    world: RenderWorld,
    style: Studio,
    contacts: Record<string, number>,
    bulbs: RenderWorld['lights'] = [],
  ): RenderWorld => {
    const interior = style === 'studio'
    const surfaces = world.surfaces.map((row) =>
      intern<Surface>(
        paints,
        row.id === 'floor'
          ? {
              ...row,
              program: stage === 'light' ? 'pavement' : 'slate',
              baseColor: interior ? [0.145, 0.15, 0.16, 1] : [0.13, 0.124, 0.118, 1],
              roughness: interior ? 0.7 : 0.86,
            }
          : row,
      ),
    )
    return validateWorld({
      ...world,
      environment: { ...world.environment, ...contacts },
      id: world.id + '/' + env.digest + '/' + style,
      surfaces,
      meshes: interior ? world.meshes.map((m) => (m.id === 'slab' ? cove : m)) : world.meshes,
      lights: [...world.lights, ...bulbs].map((l) =>
        intern(lights, l.id === 'key' && style !== 'stripes' ? env.key : l),
      ),
      ...(interior ? { probes } : {}),
    })
  }
}
export function photoRenderer(device: Device, env: Environment, uploaded?: () => void) {
  return createRenderer({
    device,
    modules: [sceneHost(), shadowHost(), probeHost(), skyHost(env, uploaded)],
  })
}
