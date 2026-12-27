import { materializeModel, type ModelArtifact, type Solid } from '../../../packages/engine/src/modeling'
import { multiply, placed } from '../../../packages/engine/src/modeling/compile'
import { EngineFault } from '../../../packages/engine/src/result'
import { car } from '../gallery/car'
import { solid, type Piece } from '../gallery/kit'

// Both models already use metres, with the axle midpoint projected onto the ground at the origin.
// Keep the gallery car's original 2.06 m wheelbase and 1.48 m track in every shot.
export const controlAlignment = {
  unit: 'm',
  right: '+X',
  up: '+Y',
  front: '+Z',
  origin: 'groundMidAxles',
  scale: 1,
  translation: [0, 0, 0],
  steering: 0,
} as const

// The gallery stored tint per profile. Separate functions that used the same tint,
// then leave all shading, including transparent lights, to the production paint table.
const roles = new Map([
  ['#119C96', 'body'],
  ['#086563', 'body'],
  ['#FFF0CD', 'ivory'],
  ['#1E252E', 'rubber'],
  ['#1F4257', 'glass'],
  ['#BCCED2', 'chrome'],
  ['#E25432', 'red'],
  ['#FFF5BE', 'lens'],
  ['#FF9526', 'amber'],
  ['#FFBE36', 'lens'],
])
function material({ id, color }: Piece) {
  if (/Disc$/.test(id)) return 'alloy'
  if (/Cap$/.test(id)) return 'chrome'
  if (/Vent\d+$|^digit|^registration$/.test(id)) return 'ink'
  if (/^grille$|^slat/.test(id)) return 'grille'
  if (/^chassis$|Axle$|^fogCase/.test(id)) return 'dark'
  const result = roles.get(color)
  if (!result) throw Error('Unmapped gallery finish on ' + id)
  return result
}

/** Read the gallery's actual profiles and placements without importing the Node project writer. */
export function control(): ModelArtifact {
  const pieces = car(controlAlignment.steering)
  const prototypes = new Map<string, Solid>()
  const local = placed({})
  const parts = pieces.map((piece) => {
    if (piece.sculpt) throw Error('Unresolved gallery sculpt on ' + piece.id)
    const { id, shape, color } = piece
    const key = JSON.stringify([shape, color])
    let geometry = prototypes.get(key)
    if (!geometry) {
      geometry = solid('shape_' + id, shape)
      prototypes.set(key, geometry)
    }
    return { id, solid: geometry, matrix: multiply(placed(piece), local), color }
  })
  const result = materializeModel(parts, 0)
  if (!result.ok) throw new EngineFault(result.error)
  const artifact = result.value
  const finishes = new Map(pieces.map((p) => [p.id, material(p)]))
  return {
    ...artifact,
    instances: artifact.instances.map((draw) => ({ ...draw, material: finishes.get(draw.part)! })),
  }
}
