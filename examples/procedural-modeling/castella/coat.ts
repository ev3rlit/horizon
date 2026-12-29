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
    const scale = f.subtract(f.divide(0.155, f.maximum(0.04, spotSize)), 1)
    const bend = (axis: 'x' | 'y' | 'z', seed: number) =>
      f.add(
        f.multiply(f.coordinate(axis, at), scale),
        f.multiply(0.012, f.noise({ at, size: 0.087, seed })),
      )
    const warped = point.warp(at, [bend('x', 23), bend('y', 39), bend('z', 11)])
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
const x = f.coordinate('x', local)
const z = f.subtract(f.coordinate('z', local), pollZ)
const c = Math.cos(headYaw) - 1,
  s = Math.sin(headYaw)
const head = fleece(
  point.warp(local, [
    f.add(f.multiply(c, x), f.multiply(s, z)),
    0,
    f.subtract(f.multiply(c, z), f.multiply(s, x)),
  ]),
)

// Deformed vertices carry rest x/y in metres as UV. The longer leg depth
// interval needs a second UNORM8 channel for the fraction of a red step.
// Both channels interpolate linearly, including across a red step boundary.
function skin(start: number, span: number, fine = false) {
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
  return { bind, coat: fleece(at).coat }
}
const tail = skin(0.3, 0.4)
const legs = skin(-0.6, 1.2, true)
const body = skin(-0.7, 1.2, true)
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

// The inner ear follows the concavity instead of a second, glued-on mesh.
const u = f.coordinate('x', point.uv()),
  v = f.coordinate('y', point.uv())
const extent = f.multiply(f.smooth(v, 0.27, 0.5), f.invert(f.smooth(v, 0.75, 0.98)))
const bowl = f.multiply(f.invert(f.smooth(f.absolute(f.subtract(u, 0.25)), 0.089, 0.166)), extent)
const inner = color.mix(color.hex('#ad5644'), color.hex('#f8b395'), f.smooth(v, 0.41, 0.92))
const ear = head.velvet(
  color.mix(
    head.pigment(f.extra(0)),
    color.mix(color.hex('#ffe4b1'), inner, bowl),
    f.smooth(v, 0.25, 0.53),
  ),
)

export const coatMaterials = [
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
