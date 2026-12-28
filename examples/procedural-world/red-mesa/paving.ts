import type { Mesh, RenderWorld, TextureData, Surface, Instance } from '@everlight/rendering/host'
import type { Landscape } from '@everlight/procedural-world/terrain'

type Road = Landscape['main']
export type Batch = Pick<RenderWorld, 'meshes' | 'textures' | 'instances' | 'surfaces'>

// A twelve metre material repeat in road space. No coplanar decal or shadow mesh.
function paving(name: string, kind: 'main' | 'side' | 'gravel'): TextureData {
  const n = 512,
    pixels = new Uint8Array(n * n * 4)
  let seed = 731
  const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const s = ((y + 0.5) / n) * 12,
        t = Math.abs(((x + 0.5) / n - 0.5) * 7.2)
      const edge = Math.abs(t - 3.39) < 0.06,
        centre = t < 0.06 && s < 3
      const grain = (noise() - 0.5) * 27 + (noise() - 0.5) * 10
      const wear = 6 * Math.sin(t * 3.6) + 3 * Math.sin(t * 13 + s * 0.1)
      let rgb = kind === 'gravel' ? [160, 127, 96] : [68 + wear, 66 + wear, 65 + wear]
      if (kind === 'main' && (edge || centre) && noise() > 0.045)
        rgb = edge ? [209, 203, 181] : [233, 170, 48]
      const crack = Math.abs(s - 6.8 - 0.12 * Math.sin(x * 0.018) - 0.032 * Math.sin(x * 0.45)) < 0.014
      for (let k = 0; k < 3; k++)
        pixels[(y * n + x) * 4 + k] = Math.max(
          0,
          Math.min(255, rgb[k] + grain * (kind === 'gravel' ? 2.5 : 1) - (crack ? 25 : 0)),
        )
      pixels[(y * n + x) * 4 + 3] = 255
    }
  return { id: name, width: n, height: n, pixels, encoding: 'color' }
}
const textures = [paving('highway', 'main'), paving('court', 'side'), paving('stones', 'gravel')]
const surfaces: Surface[] = textures.map((t) => ({
  id: t.id,
  program: 'standard',
  textures: { baseColor: t.id },
  roughness: 0.91,
  metallic: 0,
}))

export function pavement(land: Landscape): Batch {
  const meshes: Mesh[] = [],
    instances: Instance[] = []
  function segment(road: Road, side: boolean) {
    const w = road.laneM,
      b = w + road.shoulderM
    const bounds = [-b - 3, -b, -w - 0.1, -w, 0, w, w + 0.1, b, b + 3]
    const edge = (s: number, t: number) => {
      const p = road.point(s, t)
      if (Math.abs(t) > b) p.y = land.visible(p.x, p.z) - 0.48
      return p
    }
    const stations = new Set(road.sections.map((row) => row.s))
    const access = land.side.laneM + land.side.shoulderM
    if (side) {
      for (const row of land.main.sections)
        if (Math.abs(row.s - land.junctionS) < b) bounds.push(land.junctionS - row.s)
      bounds.sort((a, b) => a - b)
    }
    if (!side)
      for (const sign of [-1, 1])
        for (const t of [0, land.side.laneM, land.side.laneM + 0.1, access])
          stations.add(land.junctionS + sign * t)
    const ss = [...stations].sort((a, b) => a - b)
    // Tile boundaries reuse identical stations on both sides. Rebase each
    // strip at its first station so long road UVs and positions remain stable.
    for (let start = 0; start < ss.length - 1;) {
      let end = start + 1
      while (end < ss.length - 1 && ss[end] < ss[start] + 128) end++
      const origin = road.at(ss[start])
      for (const asphalt of [true, false]) {
        const id = `road_${+side}_${start}_${+asphalt}`
        const positions: number[] = [],
          normals: number[] = [],
          uvs: number[] = [],
          indices: number[] = []
        for (let k = 0; k < bounds.length - 1; k++) {
          const lo = bounds[k],
            hi = bounds[k + 1]
          if (hi - lo < 1e-8) continue
          if (asphalt !== (lo >= -w && hi <= w)) continue
          let prev = -1
          for (let i = start; i <= end; i++) {
            const s = ss[i],
              sec = road.at(s),
              a = edge(s, lo),
              b = edge(s, hi)
            const j = positions.length / 3
            const dx = b.x - a.x,
              dy = b.y - a.y,
              dz = b.z - a.z
            const nx = dy * sec.fz - dz * sec.grade,
              ny = dz * sec.fx - dx * sec.fz,
              nz = dx * sec.grade - dy * sec.fx
            const l = Math.hypot(nx, ny, nz)
            for (const [pt, t] of [
              [a, lo],
              [b, hi],
            ] as const) {
              positions.push(pt.x - origin.x, pt.y - origin.y, pt.z - origin.z)
              normals.push(nx / l, ny / l, nz / l)
              uvs.push(asphalt ? 0.5 + t / (2 * w) : t / 3, s / (asphalt ? 12 : 3))
            }
            if (
              prev >= 0 &&
              (side || lo < w || Math.abs((ss[i - 1] + s) * 0.5 - land.junctionS) >= access)
            )
              indices.push(prev, prev + 1, j, j, prev + 1, j + 1)
            prev = j
          }
        }
        if (!indices.length) continue
        meshes.push({
          id,
          positions: new Float32Array(positions),
          normals: new Float32Array(normals),
          uvs: new Float32Array(uvs),
          indices: new Uint32Array(indices),
          upload: 'immediate',
        })
        instances.push({
          id,
          mesh: id,
          surface: asphalt ? (side ? 'court' : 'highway') : 'stones',
          position: [origin.x, origin.y, origin.z],
          castShadow: false,
        })
      }
      start = end
    }
  }
  // Widen the two ends without laying a second surface across the running lanes.
  for (const start of [true, false]) {
    const road = land.main,
      end = start ? 0 : road.length,
      sign = start ? 1 : -1,
      origin = road.at(end)
    const positions: number[] = [],
      normals: number[] = [],
      uvs: number[] = [],
      indices: number[] = []
    const id = start ? 'southCourt' : 'northCourt'
    for (const hand of [-1, 1]) {
      for (let i = 0; i <= 145; i++) {
        const u = (i - (i > 72 ? 73 : 72)) * 0.25
        const local = road.at(end + sign * Math.max(0, u)),
          r = road.laneM + road.shoulderM
        const width = Math.sqrt(Math.max(0.0001, 18 ** 2 - u * u))
        const inside = i <= 72 ? 0 : r
        if (width <= inside && u >= 0) break
        const from = positions.length / 3
        for (let j = 0; j <= 18; j++) {
          const t = hand * (inside + ((width - inside) * j) / 18)
          const x = local.x - local.fz * t + local.fx * sign * Math.min(0, u)
          const z = local.z + local.fx * t + local.fz * sign * Math.min(0, u)
          const y = land.height(x, z)
          positions.push(x - origin.x, y - origin.y, z - origin.z)
          const n = land.ground(x, z).normal
          normals.push(...n)
          uvs.push(t / 7.2, u / 12)
          if (i > 0 && j > 0 && i !== 73) {
            const k = from + j
            const face = [k - 20, k - 19, k - 1, k - 1, k - 19, k]
            indices.push(...(hand * sign > 0 ? face : face.reverse()))
          }
        }
      }
    }
    meshes.push({
      id,
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
      upload: 'immediate',
    })
    instances.push({
      id,
      mesh: id,
      surface: 'court',
      position: [origin.x, origin.y, origin.z],
      castShadow: false,
    })
  }
  segment(land.main, false)
  segment(land.side, true)
  return { meshes, textures, surfaces, instances: Object.freeze(instances) }
}
