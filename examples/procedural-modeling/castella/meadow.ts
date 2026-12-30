import { halton, type Mesh, type RenderWorld } from '@everlight/rendering/host'
import { add, cross, mul, sub, unit, type Vector } from 'everlight-engine/geometry'
import { linearRGB } from 'everlight-engine/modeling'

const leaves = ['#87935b', '#a5a95f', '#d2ae5c', '#ddbd76', '#c89653'].map((c) => linearRGB(c))
const petals = ['#fff0be', '#f59066', '#ffcf61'].map((c) => linearRGB(c))
const pollen = linearRGB('#de782c')
const turn = Math.PI * 2
type Verge = Pick<RenderWorld, 'meshes' | 'instances' | 'surfaces'>

/** A strip long enough for the whole tracking shot. Only its placement changes with travel. */
export function meadow(): (distance: number) => Verge {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const tangents: number[] = []
  function vertex(p: Vector, n: Vector, pigment: Vector, light = 1) {
    positions.push(...p)
    normals.push(...n)
    tangents.push(...unit(cross(n, [0, 0, 1])), 1)
    colors.push(...pigment.map((c) => Math.min(1, c * light)), 1)
    return positions.length / 3 - 1
  }

  // A ribbon rises from the darker crown and curls away from the stem at its tip.
  function leaf(root: Vector, height: number, angle: number, lean: number, tint: Vector, bud: boolean) {
    const dx = Math.cos(angle),
      dz = Math.sin(angle)
    const across = unit([0.46 + 0.46 * dz, 0, 1])
    const n = unit([0.56 + 0.26 * dx, 0.84, -0.35 * dz])
    const bend = [dx * lean, 0, dz * lean + 0.15]
    const at = (t: number) => add(root, add([0, t * height, 0], mul(bend, height * t * t)))
    const radius = height * (bud ? 0.012 : 0.068)
    const a = positions.length / 3
    for (const t of [0, 0.56]) {
      const p = at(t),
        w = mul(across, radius * (1 - t * 0.42))
      vertex(sub(p, w), n, tint, 0.42 + t)
      vertex(add(p, w), n, tint, 0.48 + t)
    }
    vertex(at(1), n, tint, 1.22)
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3, a + 2, a + 4, a + 3)
    return at(1)
  }

  function bloom(p: Vector, radius: number, phase: number, tint: Vector) {
    const n = unit([0.65, 0.74, 0.33 * Math.sin(phase)])
    const u = unit(cross(n, [1, 0, 0])),
      v = cross(n, u)
    const rim = (a: number, r: number) =>
      add(p, mul(add(mul(u, Math.cos(a)), mul(v, Math.sin(a))), r * radius))
    const heart = vertex(add(p, mul(n, 0.26 * radius)), n, pollen)
    for (let k = 0; k < 5; k++) {
      const a = phase + (turn * k) / 5
      const left = vertex(rim(a - turn / 10, 0.36), n, pollen)
      const right = vertex(rim(a + turn / 10, 0.36), n, pollen)
      const lip = vertex(add(rim(a - 0.29, 0.9), mul(n, radius * 0.22)), n, tint)
      const tip = vertex(add(rim(a + 0.2, 1), mul(n, radius * 0.31)), n, tint)
      indices.push(heart, left, right, left, lip, right, right, lip, tip)
    }
  }

  // Broken banks of taller seed grass behind the trail, low and sparse on the camera side.
  function bank(start: number, end: number, count: number, height: number, seed: number) {
    for (let i = seed; i < seed + count; i++) {
      const x = start + (end - start) * halton(i, 2)
      const z = -15 + halton(i, 3) * 25
      const patch = Math.sin(2.7 * x + 1.5 * z) * Math.sin(4 * x - 2.6 * z)
      if (patch < -0.5) continue
      const h = height * (0.55 + 0.35 * halton(i, 5) + 0.18 * patch)
      const tint = leaves[Math.floor(halton(i, 7) * leaves.length)]
      const flowers = halton(i, 11) < 0.11
      for (let b = 0; b < 9; b++) {
        const angle = turn * halton(i, 13) + b * 2.4
        const root = [x + h * 0.22 * Math.cos(angle), -0.003, z + h * 0.22 * Math.sin(angle)]
        const bud = flowers && b < 2
        const l = h * (bud ? 1.15 + b * 0.24 : 0.5 + 0.5 * halton(9 * i + b, 17))
        const tip = leaf(root, l, angle, bud ? 0.16 : 0.22 + 0.076 * b, tint, bud)
        if (bud) bloom(tip, Math.min(0.028, h * 0.18), angle, petals[i % 3])
      }
    }
  }
  bank(0.69, 1.12, 98, 0.061, 1)
  bank(1.25, 2.45, 230, 0.135, 101)
  bank(-0.68, -2.1, 290, 0.16, 401)
  bank(-2.1, -6.9, 650, 0.29, 701)

  const id = 'meadow'
  const mesh: Mesh = {
    id,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    tangents: new Float32Array(tangents),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  }
  const surfaces = [{ id, program: 'calfFringe', metallic: 0, roughness: 0.94 }]
  return (distance) => ({
    meshes: [mesh],
    surfaces,
    instances: [{ id, mesh: id, surface: id, position: [0, 0, distance] }],
  })
}
