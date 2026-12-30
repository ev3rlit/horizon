import * as modeling from 'everlight-engine/modeling'
import { halton, type Mesh } from '@everlight/rendering/host'
import { add, cross, dot, mul, sub, unit } from 'everlight-engine/geometry'
import { bindThroatCoat } from './coat'

// A separate batch per moving surface. Millimetres at the tip, half width at
// the root. Triangles are drawn from both sides and shaded like the skin.
const growth = {
  throat_coat: { count: 1250, lift: 3.9, length: 6.1, radius: 0.52, flow: [0, -0.55, 1] },
  barrel_coat: { count: 16000, lift: 5.2, length: 8.2, radius: 0.61, flow: [0, -0.8, 1] },
  head_honey: { count: 4600, lift: 3.2, length: 5, radius: 0.46, flow: [0, 0.4, 1] },
  forelegs_coat: { count: 3200, lift: 3.4, length: 5.6, radius: 0.46, flow: [0, -1, 0.13] },
  hindlegs_coat: { count: 3200, lift: 3.4, length: 5.6, radius: 0.46, flow: [0, -1, 0.13] },
}

// Sample equal areas, including at the poles of the sheets. Sorted samples
// retain the left/right halves used by bindStride without consulting x.
export function down(
  source: Mesh,
  joined = false,
  record?: (face: number, r: number, v: number) => void,
): Mesh | undefined {
  const profile = growth[source.id as keyof typeof growth]
  if (!profile) return
  const count = joined
    ? profile.count + growth.forelegs_coat.count + growth.hindlegs_coat.count
    : profile.count
  const leg = growth.forelegs_coat
  // The two legs have different areas. Keep exactly half the samples on each side
  // so the stride can bind each half of the vertex buffer independently.
  const { indices: tri } = source
  const sample = source.id.endsWith('legs_coat')
    ? [tri.subarray(0, tri.length / 2), tri.subarray(tri.length / 2)].map((indices) =>
        modeling.surfaceSampler({ ...source, indices }),
      )
    : [
        modeling.surfaceSampler(
          source,
          joined
            ? (a, b, c) =>
                0.32 + 0.68 * Math.min(1, Math.max(0, ((a[1] + b[1] + c[1]) / 3 - 0.54) / 0.205))
            : undefined,
        ),
      ]
  const positions = new Float32Array(9 * count),
    normals = new Float32Array(9 * count)
  const tangents = new Float32Array(12 * count)
  const indices = new Uint32Array(3 * count)
  for (let i = 0; i < count; i++) {
    const noise = (base: number) => halton(i + 1, base)
    const t = ((i + noise(2)) / count) * sample.length
    const half = Math.floor(t)
    const { point: o, normal, face } = sample[half](t - half, noise(3), noise(5))
    record?.(face, noise(3), noise(5))
    const q = joined ? Math.min(1, Math.max(0, (0.82 - o[1]) / 0.26)) : 0
    const mix = (body: number, limb: number) => body + q * (limb - body)
    const flow = [0, mix(profile.flow[1], leg.flow[1]), mix(profile.flow[2], leg.flow[2])]
    const brush = [0.48 * (noise(7) - 0.5), flow[1] + 0.4 * (noise(11) - 0.5), flow[2]]
    const along = unit(sub(brush, mul(normal, dot(normal, brush))))
    const width = unit(add(cross(normal, along), mul(normal, noise(13) - 0.5)))
    const root = add(o, mul(normal, -0.00035))
    const size = (0.6 + 0.7 * noise(17)) * 0.001
    const radius = mix(profile.radius, leg.radius) * (0.6 + 0.8 * noise(19)) * 0.001
    const tip = add(
      add(o, mul(along, mix(profile.length, leg.length) * size)),
      mul(normal, mix(profile.lift, leg.lift) * size),
    )
    const shade = unit(add(normal, mul(along, 0.16 * (noise(23) - 0.3))))
    const tangent = unit(cross(shade, along))
    positions.set(sub(root, mul(width, radius)), 9 * i)
    positions.set(add(root, mul(width, radius)), 9 * i + 3)
    positions.set(tip, 9 * i + 6)
    for (let k = 3 * i; k < 3 * i + 3; k++) {
      normals.set(shade, 3 * k)
      tangents.set([...tangent, 1], 4 * k)
    }
    indices.set([3 * i, 3 * i + 2, 3 * i + 1], 3 * i)
  }
  const id = source.id.replace('_coat', '_down_coat').replace('_honey', '_down_honey')
  return { id, positions, normals, tangents, indices }
}

// Keep each strand on one material point while the throat bends. Its comb
// direction follows the change of the local normal, with no new sampling.
export function bindDown(skin: Mesh) {
  const roots: { sample: (p: Float32Array) => number[]; a: number[]; n: number[] }[] = []
  const hair = bindThroatCoat(
    down(skin, false, (face, r, v) => {
      const u = Math.sqrt(r)
      const weights = [1 - u, u * (1 - v), u * v]
      const sample = (p: Float32Array) =>
        [0, 1, 2].map((k) =>
          weights.reduce((sum, w, j) => sum + w * p[skin.indices[3 * face + j] * 3 + k], 0),
        )
      roots.push({ sample, a: sample(skin.positions), n: unit(sample(skin.normals)) })
    })!,
  )
  return (posed: Mesh, scale: number): Mesh => {
    const positions = hair.positions.slice(),
      normals = hair.normals.slice(),
      tangents = hair.tangents!.slice()
    roots.forEach(({ sample, a, n }, i) => {
      const b = sample(posed.positions),
        m = unit(sample(posed.normals))
      const axis = cross(n, m),
        k = 1 / Math.max(0.0001, 1 + dot(n, m))
      const turn = (v: number[]) => add(add(v, cross(axis, v)), mul(cross(axis, cross(axis, v)), k))
      for (let j = 3 * i; j < 3 * i + 3; j++) {
        const read = (p: Float32Array, offset: number) => [p[offset], p[offset + 1], p[offset + 2]]
        positions.set(add(b, mul(turn(sub(read(positions, 3 * j), a)), scale)), 3 * j)
        normals.set(turn(read(normals, 3 * j)), 3 * j)
        tangents.set(turn(read(tangents, 4 * j)), 4 * j)
      }
    })
    return { ...hair, positions, normals, tangents, upload: 'immediate' }
  }
}
