import { declareField, fields as f } from '@everlight/rendering/features'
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

export const motorcycleStudio = studioFor<Exhibit>((env) => {
  const make = studio(),
    place = photoSet(env)
  return {
    document: photoDocument('studio', env, 'photo', false, contact),
    world({ artifact }, _, revision) {
      const assembled = make(artifact, base, 'studio', (i, state) => {
        const material = paint(i, state)
        const role = i.material!
        if (role === 'body')
          return { ...material, baseColor: [0.96, 0.131, 0.019, 1], metallic: 0.34, roughness: 0.225 }
        if (role === 'bulb') return { ...material, emissive: [12, 9.4, 6.5] }
        const treatment = treatments[role]
        return treatment ? { ...material, program: treatment } : material
      })
      return place({ ...assembled, id: 'ember', revision }, 'studio', {
        'bike.present': Number(!!artifact.instances.length),
      })
    },
  }
})
export function motorcycleLens(shot: Shot, aspect: number) {
  const eye =
    shot === 'front'
      ? ([2.85, 1.27, -2.44] as const)
      : shot === 'box'
        ? ([2.85, 1.6, 2.2] as const)
        : ([3.68, 1, -0.72] as const)
  return { ...lens(eye, [0, 0.52, 0], aspect), iso: 164 }
}
