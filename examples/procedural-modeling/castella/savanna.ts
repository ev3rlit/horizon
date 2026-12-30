import {
  mergeMeshes,
  planeMesh,
  sheetMesh,
  sphereMesh,
  tubeMesh,
  halton,
  type Mesh,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import { color, defineMaterial, surface, field as f, point } from '@everlight/rendering/material'
import { linearRGB } from 'everlight-engine/modeling'
import { meadow } from './meadow'

// Warm distance haze. These far ridges and the sky stay outside the shadow map.
const at = point.object({ shared: true })
const grit = f.fbm({ at, size: 0.14, seed: 13, octaves: 3 })
const bank = f.smooth(f.add(f.absolute(f.coordinate('x', at)), f.multiply(0.16, grit)), 0.46, 1.55)
// The last four values give scale at the four feet with falloff as
// each hoof rises. At least two feet support the body throughout the walk.
const scales = [4, 5, 6, 7].map((i) => f.extra(i))
const size = f.maximum(
  0.1,
  scales.reduce((a, b) => f.maximum(a, b)),
)
const sq = (x: ReturnType<typeof f.extra>) => f.multiply(x, x)
const contact = scales
  .map((v, i) => {
    const x = f.multiply(9, f.subtract(f.divide(f.coordinate('x'), size), i % 2 ? 0.134 : -0.134))
    const z = f.multiply(6.4, f.divide(f.subtract(f.coordinate('z'), f.extra(i)), size))
    const d = f.add(sq(x), sq(z))
    return f.multiply(
      f.divide(v, size),
      f.add(
        f.multiply(0.6, f.invert(f.smooth(d, 0.07, 1.22))),
        f.multiply(0.22, f.invert(f.smooth(d, 0.1, 5))),
      ),
    )
  })
  .reduce((a, b) => f.maximum(a, b))
const dy = f.subtract(f.coordinate('y', at), 5.27)
const dz = f.subtract(f.coordinate('z', at), 18.75)
const aureole = f.divide(15200, f.add(1, sq(dy), f.multiply(0.8, sq(dz))))
export const daylight = [
  defineMaterial(
    'horizon',
    surface.of({
      color: color.rgb(0, 0, 0),
      roughness: 1,
      emissive: color.scale(
        color.mix(color.vertex(), color.rgb(1, 0.63, 0.25), f.multiply(0.00007, aureole)),
        f.add(6600, aureole),
      ),
    }),
    { doubleSided: true },
  ),
  defineMaterial(
    'trail',
    surface.of({
      color: color.scale(
        color.mix(color.hex('#eaae66'), color.hex('#929549'), bank),
        f.multiply(f.subtract(1, contact), f.add(0.98, f.multiply(0.14, grit))),
      ),
      roughness: 1,
    }),
    { doubleSided: true },
  ),
]
function tint(m: Mesh, shade: (x: number, y: number, z: number) => Vec3): Mesh {
  const colors = new Float32Array((m.positions.length / 3) * 4)
  for (let i = 0; i < m.positions.length; i += 3)
    colors.set([...shade(m.positions[i], m.positions[i + 1], m.positions[i + 2]), 1], (i / 3) * 4)
  return { ...m, colors }
}
function sky() {
  const base = sheetMesh('sky', {
    columns: 100,
    rows: 40,
    at: (u, v) => [-26, -1 + 18 * v, -22 + 72 * u],
  })
  const vault = tint(base, (_, y, z) => {
    const h = Math.min(1, Math.max(0, (y - 2.4) / 7.2))
    const glow = Math.exp(-((z - 16) ** 2 + (y - 3.6) ** 2) / 18)
    return [Math.min(1, 1.14 - 1.09 * h + 0.42 * glow), 0.57 - 0.18 * h + 0.16 * glow, 0.208 + 0.48 * h]
  })
  const range = (x: number, height: number, amp: number, c: string) => {
    const mesh = sheetMesh('ridge', {
      columns: 450,
      rows: 1,
      at: (u, v) => {
        const z = u * 60 - 20
        const wave =
          Math.sin(z * 0.72 + x) +
          0.5 * Math.sin(1.08 * z) +
          0.2 * Math.sin(2.4 * z + x) +
          0.05 * Math.cos(5.1 * z)
        return [x, -0.3 + v * (0.3 + height + amp * wave), z]
      },
    })
    const rgb = linearRGB(c)
    return tint(mesh, () => rgb)
  }
  return mergeMeshes('sky', [
    { mesh: vault },
    { mesh: range(-23, 2.2, 0.52, '#db9b77') },
    { mesh: range(-19, 1.22, 0.32, '#bf9467') },
    { mesh: range(-14, 0.61, 0.19, '#ab9457') },
  ])
}

// Forked silhouettes with broad, level acacia crowns. Build once, then
// translate the whole grove at ground speed behind the path.
function woodland() {
  const parts: Parameters<typeof mergeMeshes>[1][number][] = []
  const seed = sphereMesh('leaf', { segments: 10, radius: 1 })
  const shades = ['#60643d', '#79783b', '#899149', '#989348'].map((c) => linearRGB(c))
  const leaves = shades.map((rgb) => tint(seed, () => rgb))
  const wood = linearRGB('#715437')
  function tree(x: number, z: number, h: number, sign: number) {
    const p = (rise: number, side: number, depth = 0): Vec3 => [
      x + depth * h,
      rise * h,
      z + sign * side * h,
    ]
    const branch = (radius: number, ...points: Vec3[]) =>
      parts.push({
        mesh: tint(tubeMesh('stem', { radius: h * radius, points, segments: 8 }), () => wood),
      })
    // Low scrub breaks the straight skyline of the plain and buries the roots.
    for (let j = 1; j <= 21; j++) {
      const r = h * (0.057 + 0.082 * halton(j, 3))
      const a = (halton(j, 2) - 0.5) * 0.66
      parts.push({
        mesh: leaves[j % 4],
        position: p(0.006, a, 0.13 * halton(j, 5)),
        scale: [r * 0.71, r * (0.14 + 0.52 * halton(j, 7)), r],
      })
    }
    const fork = p(0.52, -0.05)
    branch(0.031, p(-0.04, 0), p(0.21, 0.013), p(0.43, -0.056), fork, p(0.66, 0.044))
    for (let i = 0; i < 8; i++) {
      const u = (i - 3.5) / 3.5
      const top = 0.94 - 0.19 * u * u + 0.065 * Math.sin(5 * i)
      const end = p(top, u * 0.65, 0.28 * Math.sin(i * 2))
      const elbow = p(0.62 + 0.15 * (1 - Math.abs(u)), 0.36 * u, 0.12 * Math.sin(i * 2))
      branch(0.016, fork, elbow, end)
      for (let j = 1; j <= 10; j++) {
        const k = i * 10 + j
        const width = 0.095 + 0.1 * halton(k, 2)
        const center: Vec3 = [
          end[0] + h * (halton(k, 3) - 0.5) * 0.36,
          end[1] + h * (halton(k, 5) - 0.5) * 0.12,
          end[2] + h * (halton(k, 7) - 0.5) * 0.35,
        ]
        if (j % 3 === 1) branch(0.006, elbow, center)
        for (let j = 1; j <= 3; j++) {
          const r = width * h * (0.3 + 0.36 * halton(k * j, 19))
          const bud: Vec3 = [
            center[0] + 0.07 * h,
            center[1] + 0.045 * h * Math.sin(k * j),
            center[2] + h * width * Math.cos(k * j),
          ]
          parts.push({ mesh: leaves[(k + j) % 4], position: bud, scale: [r, 0.47 * r, r] })
        }
        parts.push({
          mesh: leaves[k % 4],
          position: center,
          scale: [h * width, h * (0.048 + 0.04 * halton(k, 13)), h * width],
        })
      }
    }
  }
  tree(-8.3, 9.03, 2.67, 1)
  tree(-9.7, -7.53, 2.95, -1)
  tree(-12.1, -10.4, 1.72, 1)
  tree(-12, 10.25, 1.49, 1)
  return mergeMeshes('acacia', parts)
}

export function savanna() {
  const verge = meadow()
  const sun = sphereMesh('sun', { radius: 1.09, segments: 56 })
  const landscape = sky(),
    trees = woodland(),
    ground = planeMesh('slab', { width: 64, depth: 100 })
  return (pose: RenderWorld, distance: number, stature: number): RenderWorld => {
    const height: number[] = [],
      depth: number[] = []
    for (const id of ['forelegs_hoof', 'hindlegs_hoof']) {
      const p = pose.meshes.find((m) => m.id === id)?.positions
      for (let side = 0; side < 2; side++) {
        const i = p ? (side * p.length) / 2 : 0
        height.push(p ? stature * Math.exp(-30 * Math.max(0, p[i + 1])) : 0)
        depth.push(p ? p[i + 2] * stature : 0)
      }
    }
    const extra = [...depth, ...height]
    const grass = verge(distance)
    const along: Vec3 = [0, 0, distance]
    return {
      ...pose,
      meshes: [
        ...pose.meshes.map((m) => (m.id === 'slab' ? ground : m)),
        landscape,
        trees,
        sun,
        ...grass.meshes,
      ],
      surfaces: [
        ...pose.surfaces.map((s) => (s.id === 'floor' ? { ...s, program: 'trail', extra } : s)),
        { id: 'sun', program: 'lit', baseColor: [1, 0.78, 0.38, 1], emissive: [40600, 24800, 8800] },
        { id: 'haze', program: 'horizon' },
        { id: 'leaves', program: 'calfFringe' },
        ...grass.surfaces,
      ],
      instances: [
        ...pose.instances.map((i) => (i.id === 'floor' ? { ...i, position: along } : i)),
        { id: 'sun', mesh: 'sun', surface: 'sun', position: [-24, 5, 17.75], castShadow: false },
        { id: 'horizon', mesh: landscape.id, surface: 'haze', position: [0, 0, 0], castShadow: false },
        { id: 'trees', mesh: trees.id, surface: 'leaves', position: along, castShadow: false },
        ...grass.instances,
      ],
      lights: pose.lights.map((l) =>
        l.kind === 'spot'
          ? {
              ...l,
              position: [4.6, 6.1, -5.8],
              range: 18,
              candela: 140000,
              direction: [-0.52, -0.45, 0.72],
            }
          : l.kind === 'directional'
            ? { ...l, illuminance: 24400, color: [1, 0.81, 0.53], direction: [0.73, -0.54, -0.42] }
            : l,
      ),
    }
  }
}
