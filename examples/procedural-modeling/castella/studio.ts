import { coatMaterials } from './coat'
import type { Environment } from '../rally/environment'
import { groom } from './groom'
import { bindThroat } from './throat'
import { animateCastella, walkingFloor } from './walk'
import { render } from '@everlight/rendering'
import {
  ambientOcclusion,
  contactShadows,
  declareField,
  fields as f,
} from '@everlight/rendering/features'
import * as modeling from 'everlight-engine/modeling'
import { lens, photoStage, studioFor, type Exhibit } from '../studio'
import type { Surface, Vec3 } from '@everlight/rendering/host'

const palette: Record<string, string> = {
  coat: 'efb866',
  honey: 'f2b665',
  cream: 'ffedcb',
  velvet: 'f6d090',
  rose: 'd38365',
  umber: '89412a',
  mane: '8a4228',
  tuft: '542c22',
  hoof: '543830',
  eye: '210f0a',
  pupil: '100908',
  glint: 'fffff6',
  line: '3b2019',
  nose: '5d3026',
  lip: 'b36345',
  blush: 'e99267',
  freckle: 'b86b34',
  iris: '693719',
  brow: 'ffdfac',
}
const tint = (hex: string) => [...modeling.linearRGB('#' + hex), 1] as const
function paint(role: string, size: number, mesh: string): Omit<Surface, 'id'> {
  const pigment = palette[role]
  if (!pigment) throw Error('Missing pigment: ' + role)
  const bright = role === 'glint'
  const glossy = ['iris', 'eye', 'pupil'].includes(role)
  const coat =
    (
      {
        tail_honey: 'calfTail',
        barrel_coat: 'calfBody',
        ears_velvet: 'calfEar',
        forelegs_coat: 'calfLeg',
        hindlegs_coat: 'calfLeg',
        head_honey: 'calfHead',
        ossicones_honey: 'calfHead',
      } as Record<string, string>
    )[mesh] ?? (role === 'coat' || role === 'honey' ? 'calfCoat' : undefined)
  const program =
    coat ?? (glossy || role === 'nose' || role === 'line' ? 'standard' : bright ? 'lit' : 'calfVelvet')
  return {
    program,
    ...(coat ? { extra: [size] } : {}),
    baseColor: tint(pigment),
    roughness: glossy ? 0.13 : 0.8,
    metallic: 0,
    ...(bright ? { emissive: [2300, 2170, 1820] as const } : {}),
  }
}
const floor = declareField('rally.ground', f.clamp(f.add(1, f.multiply(0, f.coordinate('x')))), {
  space: 'world',
  slot: true,
  unit: 'normalized',
  range: [0, 1],
})
export function giraffeSet(env: Environment) {
  const stage = photoStage(env, 'castella', floor)
  return {
    motion: animateCastella,
    present: bindThroat,
    document: render.define(
      'CastellaPortrait',
      stage.document,
      ...coatMaterials,
      walkingFloor,
      render.remove('lighting.occlusion', 'feature'),
      ambientOcclusion({ radiusM: 0.104, biasM: 0.002, samples: 24 }),
      render.remove('shadow.contacts', 'feature'),
      contactShadows({ length: 0.085, thickness: 0.01, steps: 24 }),
    ),
    world({ artifact, dimensions }: Exhibit, _: boolean, revision: number) {
      const room = stage.world(
        artifact,
        revision,
        (i) => paint(i.material!, dimensions.spotSize / 1000, i.mesh.id),
        {},
        [
          {
            kind: 'spot',
            id: 'softbox',
            position: [2.4, 3.4, -3.25],
            direction: [-0.54, -0.49, 0.69],
            color: [1, 0.947, 0.866],
            candela: 24500,
            radius: 1.2,
            inner: 0.42,
            outer: 0.85,
            range: 10,
          },
        ],
      )
      return groom(
        {
          ...room,
          surfaces: room.surfaces.map((s) =>
            s.id === 'floor'
              ? { ...s, program: 'pavement', baseColor: tint('a8c1a3'), roughness: 0.97 }
              : s,
          ),
        },
        dimensions.neckLength,
      )
    },
  }
}
export const castellaStudio = studioFor<Exhibit>(giraffeSet)
export const castellaPivot = (shot: string): Vec3 =>
  shot === 'face' ? [0.066, 1.694, -0.63] : [0, 0.988, -0.133]
export function castellaLens(shot: string, aspect: number) {
  const face = shot === 'face'
  const eye: Vec3 = face
    ? [1.14, 1.83, -2.32]
    : shot === 'side'
      ? [5.72, 1.48, -0.54]
      : shot === 'box'
        ? [4.28, 4.18, -3.78]
        : shot === 'head'
          ? [0, 1.25, -5.95]
          : [4.45, 1.63, -4]
  const target: Vec3 = castellaPivot(shot)
  const cam = lens(eye, target, aspect)
  return { ...cam, iso: 188, fov: 2 * Math.atan(Math.max(0.203, 0.187 / aspect)) }
}
