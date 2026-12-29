import { render } from '@everlight/rendering'
import { finishMaterials, finishProgram } from './finishes'
import { upholstery, upholsteryMaterials } from './materials'
import {
  ambientOcclusion,
  contactShadows,
  declareField,
  fields as f,
  localShadows,
} from '@everlight/rendering/features'
import { rectangle } from '../rally/ground'
import { studio } from '../rally/scene'
import { base } from '../rally/parts'
import { paint, treatments } from '../rally/paint'
import { photoDocument, photoSet } from '../rally/photography'
import { studioFor } from '../pickup/viewport'
import { lens, type Exhibit, type Shot } from '../pickup/studio'

const x = f.coordinate('x')
const z = f.coordinate('z')
function wheel(centre: number, half: number) {
  const offset = f.subtract(z, centre)
  return f.maximum(
    rectangle(x, offset, half * 0.48, 0.059, 0.006),
    rectangle(x, offset, half, 0.162, 0.048),
  )
}
const contact = declareField(
  'rally.ground',
  f.clamp(
    f.subtract(
      1,
      f.multiply(
        f.input('bike.present'),
        f.maximum(wheel(-0.71, 0.05), wheel(0.71, 0.071), rectangle(x, z, 0.145, 0.285, 0.17)),
      ),
    ),
  ),
  { space: 'world', slot: true, unit: 'normalized', range: [0, 1] },
)

// Keep the environment key and camera exposure fixed. This broad, shadowed
// source reaches the front of the crankcase and the sides of the cooling fins.
const fill = {
  kind: 'spot',
  id: 'emberFill',
  position: [2.064, 1.508, -0.696],
  direction: [-0.86, -0.42, 0.29],
  color: [1, 0.966, 0.92],
  candela: 10800,
  radius: 0.5,
  inner: 0.5,
  outer: 0.68,
  range: 7.5,
} as const

const satinMetal = { metallic: 0.9, roughness: 0.32 }
const trim: Readonly<Record<string, Partial<ReturnType<typeof paint>> | undefined>> = {
  ink: { baseColor: [0.015, 0.016, 0.018, 1], roughness: 0.41 },
  dark: { baseColor: [0.026, 0.026, 0.028, 1], roughness: 0.41 },
  grille: { baseColor: [0.026, 0.027, 0.029, 1], roughness: 0.41 },
  alloy: satinMetal,
  flute: satinMetal,
  chrome: { metallic: 0.95, roughness: 0.245 },
  steel: { metallic: 0.9 },
}
export const motorcycleStudio = studioFor<Exhibit>((env) => {
  const make = studio(),
    place = photoSet(env)
  return {
    document: render.define(
      'EmberPhoto',
      photoDocument('studio', env, 'photo', false, contact),
      // Match the sampling neighbourhood to the 15 mm fin spacing.
      render.remove('lighting.occlusion', 'feature'),
      ambientOcclusion({ radiusM: 0.075, biasM: 0.0015, samples: 24 }),
      render.remove('shadow.contacts', 'feature'),
      contactShadows({ length: 0.072, thickness: 0.008, steps: 24 }),
      // Only one local fixture. The direct light list leaves room for its shadow atlas on GL.
      render.remove('lighting.clusters', 'feature'),
      localShadows({ resolution: 1024, largest: 1024, lights: 1, updates: 1 }),
      ...upholsteryMaterials,
      ...finishMaterials,
    ),
    world({ artifact, dimensions }, _, revision) {
      const assembled = make(artifact, base, 'studio', (i, state) => {
        const role = i.material!
        const material = { ...paint(i, state), ...trim[role] }
        if (role === 'saddle' || role === 'thread' || role === 'leather')
          return { ...material, program: upholstery[role] }
        const treatment = finishProgram(i.mesh.id, role) ?? treatments[role]
        if (treatment === 'emberLens')
          return { ...material, program: treatment, extra: [dimensions.lampHeight / 1000] }
        return treatment ? { ...material, program: treatment } : material
      })
      return place(
        { ...assembled, id: 'ember', revision },
        'studio',
        {
          'bike.present': Number(!!artifact.instances.length),
        },
        [fill],
      )
    },
  }
})
const details = {
  saddle: { eye: [0.92, 1.27, 0.62], target: [0, 0.814, 0.323] },
  tank: { eye: [0.975, 1.38, 0.245], target: [0, 0.834, -0.152] },
  engine: { eye: [1.53, 0.63, -0.305], target: [0.1, 0.402, -0.092] },
  exhaust: { eye: [1.28, 0.49, 0.8], target: [0.155, 0.265, 0.411] },
  wheel: { eye: [0.93, 0.53, -1.4], target: [0.02, 0.337, -0.71] },
  dials: { eye: [0.027, 1.339, -0.14], target: [0, 0.966, -0.497] },
  lamp: { eye: [0.36, 0.97, -1.37], target: [0, 0.815, -0.642] },
} as const

export type DetailShot = keyof typeof details
export const isDetailShot = (shot: string | null): shot is DetailShot =>
  !!shot && Object.hasOwn(details, shot)

export function motorcycleLens(shot: Shot | DetailShot, aspect: number) {
  if (isDetailShot(shot)) {
    const { eye, target } = details[shot]
    return { ...lens(eye, target, aspect), iso: 164 }
  }
  const eye =
    shot === 'front'
      ? ([2.85, 1.27, -2.44] as const)
      : shot === 'box'
        ? ([2.85, 1.6, 2.2] as const)
        : ([3.68, 1, -0.72] as const)
  return { ...lens(eye, [0, 0.52, 0], aspect), iso: 164 }
}
