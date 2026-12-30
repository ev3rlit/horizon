import type { Mesh } from '@everlight/rendering/host'
import {
  color,
  defineMaterial,
  field as f,
  point,
  slope,
  surface,
  type Color,
  type FieldLike,
} from '@everlight/rendering/material'
import { headYaw, pollZ } from './design'

// All body sections share one coat in the calf's rest frame, in metres.
function fleece(at: ReturnType<typeof point.world>) {
  const y = f.coordinate('y', at)
  const down = f.noise({ at: point.stretch(at, [1, 0.29, 1]), size: 0.0017, seed: 7 })
  const tufts = f.fbm({ at: point.stretch(at, [1, 0.52, 1]), size: 0.012, octaves: 3, seed: 29 })
  const velvet = (pigment: Color) =>
    surface.detail(
      surface.of({
        color: color.scale(pigment, f.add(1, f.multiply(0.18, tufts), f.multiply(0.29, down))),
        roughness: f.add(0.82, f.multiply(0.09, tufts)),
      }),
      slope.add(slope.of(down, 0.000078), slope.of(tufts, 0.00013)),
    )

  function pigment(spotSize: FieldLike) {
    // Scale the cells alone. Changing the markings leaves the hair and socks intact.
    const density = f.divide(0.155, f.maximum(0.04, spotSize))
    const scale = f.subtract(density, 1)
    const bend = (axis: 'x' | 'y' | 'z', seed: number) =>
      f.add(
        f.multiply(f.coordinate(axis, at), scale),
        f.multiply(0.012, f.noise({ at, size: 0.087, seed })),
      )
    // Reserve another row of cells for the neck's growth. Apply the same
    // continuous rest-space field through the jaw, ears and crown.
    const stretch = f.multiply(0.26, density, f.smooth(y, 1.1, 1.55))
    const warped = point.warp(at, [bend('x', 23), f.add(bend('y', 39), stretch), bend('z', 11)])
    const cells = f.cells({ at: warped, size: 0.155, jitter: 0.88, seed: 17 })
    // Let corners recede a little farther than the middle of each edge.
    const margin = f.add(
      cells.edge,
      f.multiply(-0.042, cells.distance, cells.distance),
      f.multiply(0.011, tufts),
      f.multiply(0.009, down),
    )
    const spots = f.multiply(f.smooth(margin, 0.009, 0.032), f.smooth(y, 0.3, 0.47))
    const caramel = color.mix(color.hex('#a34e20'), color.hex('#cf7832'), cells.random())
    return color.mix(color.hex('#ffe4ad'), caramel, spots)
  }

  return { velvet, pigment, coat: (size: FieldLike) => velvet(pigment(size)) }
}
const local = point.object({ shared: true })
const { velvet, coat: calfCoat } = fleece(local)
export { calfCoat }

// Object space undoes the live pose and the original turn around the poll.
// Reapply just the latter to sample the very same spots as the neck at rest.
function turn(at: ReturnType<typeof point.world>) {
  const x = f.coordinate('x', at)
  const z = f.subtract(f.coordinate('z', at), pollZ)
  const c = Math.cos(headYaw) - 1,
    s = Math.sin(headYaw)
  return point.warp(at, [
    f.add(f.multiply(c, x), f.multiply(s, z)),
    0,
    f.subtract(f.multiply(c, z), f.multiply(s, x)),
  ])
}
const head = fleece(turn(local))

// Deformed vertices carry rest x/y in metres as UV. The longer leg depth
// interval needs a second UNORM8 channel for the fraction of a red step.
// Both channels interpolate linearly, including across a red step boundary.
function skin(start: number, span: number, fine = false, transform = (p: typeof local) => p) {
  const depth = fine ? f.add(f.vertex('r'), f.multiply(f.vertex('g'), 1 / 255)) : f.vertex('r')
  const at = point.warp(point.uv(), [0, 0, f.add(start, f.multiply(depth, span))])
  function bind(mesh: Mesh): Mesh {
    const count = mesh.positions.length / 3
    const uvs = new Float32Array(count * 2),
      colors = new Float32Array(count * 4).fill(1)
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = mesh.positions[i * 3]
      uvs[i * 2 + 1] = mesh.positions[i * 3 + 1]
      const unit = (mesh.positions[i * 3 + 2] - start) / span
      colors[i * 4] = fine ? Math.floor(unit * 255) / 255 : unit
      if (fine) colors[i * 4 + 1] = unit * 255 - Math.floor(unit * 255)
    }
    return { ...mesh, uvs, colors }
  }
  return { bind, at, ...fleece(transform(at)) }
}
const face = skin(-1, 0.75, true, turn)
export const portraitCoat = defineMaterial('portraitCoat', face.coat(f.extra(0)), { doubleSided: true })
// Warm cream near the cheeks, deeper brown towards the nostrils. Both
// the hair grain and the transition stay in the muzzle's rest coordinates.
const tip = f.invert(f.smooth(f.coordinate('z', face.at), -0.923, -0.795))
const leather = color.mix(color.hex('#e3b579'), color.hex('#986144'), tip)
export const portraitMuzzle = defineMaterial(
  'portraitMuzzle',
  fleece(face.at).velvet(color.mix(color.surface(), leather, f.extra(0))),
  { doubleSided: true },
)
export function bindPortrait(mesh: Mesh): Mesh {
  return mesh.id === 'head_velvet' || /^(head(_down)?|ossicones)_honey$/.test(mesh.id)
    ? face.bind(mesh)
    : mesh
}
// Offset the interval by half a red step. Its coarse channel still rounds
// to the nearest step while green retains the exact attachment depth.
const tail = skin(0.3 - 0.2 / 255, 0.4, true)
const legs = skin(-0.6, 1.2, true)
const body = skin(-0.7, 1.2, true)
const throat = skin(-0.86, 0.66, true)
export const bindThroatCoat = throat.bind
export function bindBodyCoat(mesh: Mesh): Mesh {
  return mesh.id === 'barrel_coat' || /^(barrel|trunk|withers|limbs)_down_coat$/.test(mesh.id)
    ? body.bind(mesh)
    : mesh
}
export function bindTailCoat(mesh: Mesh): Mesh {
  return mesh.id === 'tail_honey' ? tail.bind(mesh) : mesh
}
export function bindLegCoat(mesh: Mesh): Mesh {
  return /^(forelegs|hindlegs)(_down)?_coat$/.test(mesh.id) ? legs.bind(mesh) : mesh
}

// Ear and temple use the same rest-frame pigment. The two free channels
// carry the fold coordinates independently of the head's coat coordinates.
export function bindEar(mesh: Mesh): Mesh {
  if (mesh.id !== 'ears_velvet' || !mesh.uvs) return mesh
  const bound = face.bind(mesh)
  for (let i = 0; i < mesh.uvs.length / 2; i++) {
    bound.colors![4 * i + 2] = mesh.uvs[2 * i]
    bound.colors![4 * i + 3] = mesh.uvs[2 * i + 1]
  }
  return bound
}
const u = f.vertex('b'),
  v = f.vertex('a')
const extent = f.multiply(f.smooth(v, 0.27, 0.5), f.invert(f.smooth(v, 0.75, 0.98)))
const bowl = f.multiply(f.invert(f.smooth(f.absolute(f.subtract(u, 0.25)), 0.089, 0.166)), extent)
const inner = color.mix(color.hex('#ad5644'), color.hex('#f8b395'), f.smooth(v, 0.41, 0.92))
const ear = face.velvet(
  color.mix(
    face.pigment(f.extra(0)),
    color.mix(color.hex('#ffe4b1'), inner, bowl),
    f.smooth(v, 0.25, 0.53),
  ),
)

export const coatMaterials = [
  defineMaterial('calfThroat', throat.coat(f.extra(0)), { doubleSided: true }),
  defineMaterial('calfBody', body.coat(f.extra(0)), { doubleSided: true }),
  defineMaterial('calfFringe', surface.of({ color: color.vertex(), roughness: 0.94 }), {
    doubleSided: true,
  }),
  defineMaterial('calfCoat', calfCoat(f.extra(0)), { doubleSided: true }),
  defineMaterial('calfHead', head.coat(f.extra(0)), { doubleSided: true }),
  defineMaterial('calfLeg', legs.coat(f.extra(0)), { doubleSided: true }),
  defineMaterial('calfTail', tail.coat(f.extra(0)), { doubleSided: true }),
  defineMaterial('calfEar', ear, { doubleSided: true }),
  defineMaterial('calfVelvet', velvet(color.surface()), { doubleSided: true }),
]
