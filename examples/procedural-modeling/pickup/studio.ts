import { declareField, fields as f } from '../../../packages/rendering/src/features'
import { lookAt, type Camera, type RenderWorld } from '../../../packages/rendering/src/host'
import { camera } from '../rally/camera'
import { type Environment } from '../rally/environment'
import { studio } from '../rally/scene'
import { rectangle } from '../rally/ground'
import { paint, treatments } from '../rally/paint'
import { base } from '../rally/parts'
import { photoDocument, photoSet } from '../rally/photography'
import { front, nose } from './parameters'
import type { ProjectEvaluation } from 'everlight-engine/modeling'
import type { V } from './forming'

// The existing diffuse ground term follows the actual two undertrays and four
// tyre contact chords. Neither the exposure nor the light rig depends on the edit.
const x = f.coordinate('x'),
  z = f.coordinate('z')
const dx = f.subtract(f.absolute(x), f.input('pickup.track'))
function tire(at: number | ReturnType<typeof f.input>) {
  const dz = f.subtract(z, at)
  return f.maximum(
    rectangle(dx, dz, f.input('pickup.patch'), f.input('pickup.near'), 0.006),
    rectangle(dx, dz, f.input('pickup.band'), f.input('pickup.far'), 0.05),
  )
}
const frame = rectangle(
  x,
  f.subtract(z, f.input('pickup.center')),
  0.497,
  f.input('pickup.length'),
  f.input('pickup.bottom'),
)
export const contact = f.clamp(
  f.subtract(1, f.maximum(frame, tire(front / 1000), tire(f.input('pickup.rear')))),
)
export const contactSlot = declareField('rally.ground', contact, {
  space: 'world',
  slot: true,
  unit: 'normalized',
  range: [0, 1],
})
export type Exhibit = Pick<ProjectEvaluation, 'artifact' | 'dimensions'>
export function ground(d: Exhibit['dimensions']) {
  if (![d.tire, d.end, d.clearance, d.track, d.rear, d.tread].every(Number.isFinite))
    throw Error('TALUS 바닥에 필요한 차체 치수를 확인하세요.')
  const chord = (rise: number) => Math.sqrt(rise * (d.tire / 1000 - rise))
  return {
    'pickup.center': (d.end + nose + 115) / 2000,
    'pickup.length': (d.end - nose - 115) / 2000,
    'pickup.bottom': d.clearance / 1000,
    'pickup.track': d.track / 1000,
    'pickup.rear': d.rear / 1000,
    'pickup.patch': d.tread * 0.00032,
    'pickup.band': d.tread * 0.00048,
    'pickup.near': chord(0.006),
    'pickup.far': chord(0.05),
  }
}
export const shots = {
  rear: { label: '후방 ¾', eye: [7.97, 3.7, 6.88] },
  front: { label: '전방 ¾', eye: [7.05, 3.22, -7.12] },
  side: { label: '측면', eye: [11, 1.19, 0.145] },
  head: { label: '전면', eye: [0, 1.42, -9.35] },
  tail: { label: '후면', eye: [0, 1.62, 9.65] },
  box: { label: '적재함', eye: [5.42, 8.15, 9.42] },
} as const
export type Shot = keyof typeof shots
export const center: V = [0, 0.94, 0.36]
// Fixed, not driven by the current length. Even the longest combined edit
// remains in frame and neither camera nor zoom reacts to a gesture.
export function pivot(shot: Shot): V {
  if (shot === 'rear') return [0, 0.85, 0.62]
  if (shot === 'box') return [0, 0.77, 1.11]
  return center
}
export function lens(eye: V, target: V, aspect: number): Camera {
  const c = camera('Bfront')
  const fov = 2 * Math.atan(Math.max(0.19, 0.364 / aspect))
  return { ...c, position: eye, rotation: lookAt(eye, target), fov }
}
export function stage(env: Environment) {
  const make = studio(),
    place = photoSet(env)
  const document = photoDocument('studio', env, 'photo', false, contactSlot)
  function world(
    { artifact, dimensions }: Exhibit,
    matte = true,
    revision = artifact.revision,
  ): RenderWorld {
    const assembled = make(artifact, base, 'studio', (i, s) => {
      if (matte && i.material === 'body')
        return { program: 'standard', baseColor: [0.4, 0.4, 0.4, 1], roughness: 0.71, metallic: 0 }
      const p = paint(i, s),
        treatment = treatments[i.material!]
      return treatment ? { ...p, program: treatment } : p
    })
    const contact = ground(dimensions)
    // Keep the lit floor before the first source exists, without phantom tyre shadows.
    if (!artifact.instances.length) {
      contact['pickup.center'] = 1000
      contact['pickup.track'] = 1000
    }
    return place({ ...assembled, id: 'talus', revision }, 'studio', contact)
  }
  return { document, world }
}
