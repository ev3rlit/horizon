import { deriveTangents, halton, type Mesh } from '@everlight/rendering/host'
import { add, cross, mul, sub, unit, type Vector } from 'everlight-engine/geometry'
import * as modeling from 'everlight-engine/modeling'

const cream = modeling.linearRGB('#ffe7b5')
const apricot = modeling.linearRGB('#f2aa80')
const chestnut = modeling.linearRGB('#673824')

// Each mirrored pair in portrait.ts consists of two indexed sheets. Keep roots
// in their UV domain, then interpolate on the actual triangle at either LOD.
function sample(mesh: Mesh, side: number, u: number, v: number) {
  const width = mesh.indices[1]
  const count = mesh.positions.length / 6
  const x = u * (width - 1),
    y = v * (count / width - 1)
  const a = side * count + Math.floor(y) * width + Math.floor(x)
  const s = x % 1,
    t = y % 1
  const b = a + (s < t ? width : 1),
    c = a + width + 1
  const at = (values: Float32Array) =>
    [0, 1, 2].map(
      (i) =>
        values[a * 3 + i] * (1 - Math.max(s, t)) +
        values[b * 3 + i] * Math.abs(s - t) +
        values[c * 3 + i] * Math.min(s, t),
    )
  const base = s < t ? a : a + 1
  const along = [0, 1, 2].map(
    (i) => mesh.positions[(base + width) * 3 + i] - mesh.positions[base * 3 + i],
  )
  return { root: at(mesh.positions), normal: unit(at(mesh.normals)), along }
}

/** Comb the ear rim towards the tip and the two velvet caps towards their crowns. */
export function fringe(source: Mesh): Mesh | undefined {
  const ear = source.id === 'ears_velvet'
  if (!ear && source.id !== 'ossicones_tuft') return
  const perSide = ear ? 1600 : 1200
  const vertices = 2 * perSide * 5
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3)
  const uvs = new Float32Array(vertices * 2),
    colors = new Float32Array(vertices * 4)
  const indices = new Uint32Array(2 * perSide * 9)
  for (let i = 0; i < 2 * perSide; i++) {
    const noise = (base: number) => halton(i + 1, base)
    const side = Math.floor(i / perSide)
    // Weight the rolled lips of the ear more heavily than its recessed bowl.
    // On the caps sample height uniformly to avoid bunching at the poles.
    const q = noise(2),
      l = noise(3)
    const edge = ear && noise(5) < 0.69
    const u = !ear ? q : edge ? (1.95 + (q < 0.5 ? 0 : 0.5) + (q % 0.5) * 0.32) % 1 : 0.1 + q * 0.3
    const v = ear ? 0.32 + 0.59 * l : 0.5 + Math.asin(1.69 * l - 0.7) / Math.PI
    const { root, normal, along } = sample(source, side, u, v)
    const across = unit(cross(normal, along))
    const sweep = 0.24 * Math.sin(29 * v + 11 * u) + 0.28 * (noise(7) - 0.5)
    const comb = unit(add(cross(across, normal), mul(across, sweep)))
    // A slight twist keeps the fibres visible along the silhouette too.
    const width = unit(add(cross(normal, comb), mul(normal, 2 * noise(11) - 1)))
    const length = (ear ? 0.011 : 0.014) * (0.65 + 0.55 * noise(13))
    const lift = (ear ? (edge ? 0.0047 : 0.0026) : 0.0064) * (0.7 + 0.55 * noise(17))
    const radius = (ear ? 0.00048 : 0.00063) * (0.62 + 0.7 * noise(19))
    const tint = !ear ? chestnut : edge ? cream : apricot
    const tone = 0.77 + 0.25 * noise(23)
    // Two tapered segments rise out of the skin, then lie along the coat.
    const first = i * 5
    function section(offset: number, t: number, r: number) {
      const p = add(add(root, mul(comb, length * t)), mul(normal, lift * t * (2 - t) - 0.00028))
      const n = unit(add(normal, mul(comb, 0.18 * t)))
      const rgb = mul(tint, tone * (0.8 + 0.33 * t))
      if (r === 0) vertex(first + offset, p, n, rgb, 0.5, t)
      else {
        vertex(first + offset, sub(p, mul(width, r)), n, rgb, 0, t)
        vertex(first + offset + 1, add(p, mul(width, r)), n, rgb, 1, t)
      }
    }
    section(0, 0, radius)
    section(2, 0.44, radius * 0.74)
    section(4, 1, 0)
    indices.set(
      [0, 2, 1, 1, 2, 3, 2, 4, 3].map((k) => first + k),
      i * 9,
    )
  }
  function vertex(i: number, p: Vector, n: Vector, rgb: Vector, u: number, v: number) {
    positions.set(p, 3 * i)
    normals.set(n, 3 * i)
    uvs.set([u, v], 2 * i)
    colors.set([...rgb.map((c) => Math.min(1, c)), 1], 4 * i)
  }
  const tangents = deriveTangents({ positions, normals, uvs, indices })
  return { id: source.id + '_fringe', positions, normals, uvs, colors, indices, tangents }
}
