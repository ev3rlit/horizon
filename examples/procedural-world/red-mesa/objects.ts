import {
  boxMesh,
  displacedSphereMesh,
  axisRotation,
  type Instance,
  type Mesh,
  type Surface,
  type Vec3,
} from '@everlight/rendering/host'
import { withLevels } from '@everlight/rendering/features'
import type { Landscape } from '@everlight/procedural-world/terrain'
import type { Batch } from './paving'

/** Bent leaves and flower stalks share a root. Thin the same fan at distance. */
function plant(id: string, brush: boolean): Mesh {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  let seed = brush ? 890 : 813
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const leaves = brush ? 136 : 64
  for (let i = 0; i < leaves; i++) {
    const a = i * 2.39996323,
      dx = Math.cos(a),
      dz = Math.sin(a)
    const extension = rand(),
      h = (1 - 0.58 * extension) * (0.6 + 0.45 * rand()),
      r = 0.09 + 0.57 * extension
    const width = (brush ? 0.042 : 0.012) * (0.65 + rand()),
      x = (rand() - 0.5) * 0.19,
      z = (rand() - 0.5) * 0.19
    const j = positions.length / 3,
      shade = 0.55 + rand() * 0.45
    for (const t of [0, 0.62, 1]) {
      const reach = t * t * r,
        brightness = shade * (0.24 + t * 0.76)
      for (const sign of [-1, 1]) {
        const w = sign * width * (1 - t * 0.98)
        positions.push(x + dx * reach - w * dz, h * t - 0.035, z + dz * reach + w * dx)
        normals.push(dx * 0.8, 0.6, dz * 0.8)
        colors.push(brightness, brightness, brightness, 1)
      }
    }
    indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2, j + 2, j + 3, j + 4, j + 3, j + 5, j + 4)
  }
  return {
    id,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    levels: [0.36, 0.14].map((amount, i) => ({
      indices: new Uint32Array(indices.slice(0, Math.floor(leaves * amount) * 12)),
      error: i ? 0.04 : 0.012,
    })),
  }
}
const meshes: Mesh[] = [
  boxMesh('kit'),
  plant('scrub', true),
  plant('grass', false),
  ...[0, 1, 2].map((i) =>
    withLevels(
      displacedSphereMesh('stone' + i, {
        detail: 2,
        seed: 39 + i,
        amplitude: 0.34,
        frequency: 2.1,
        octaves: 3,
      }),
      { levels: 2 },
    ),
  ),
]
const pigment: Record<string, Vec3> = {
  dry: [0.6, 0.36, 0.135],
  sage: [0.18, 0.19, 0.063],
  olive: [0.21, 0.155, 0.04],
  sand: [0.49, 0.31, 0.16],
  brick: [0.33, 0.11, 0.046],
  shale: [0.21, 0.112, 0.063],
  rust: [0.37, 0.079, 0.035],
  chalk: [0.59, 0.51, 0.39],
  trim: [0.082, 0.07, 0.065],
  window: [0.038, 0.065, 0.072],
  concrete: [0.24, 0.2, 0.16],
}
const surfaces: Surface[] = Object.entries(pigment).map(([id, c]) => ({
  id: 'local_' + id,
  program: 'standard',
  baseColor: [...c, 1],
  metallic: id === 'window' ? 0.36 : 0,
  roughness: id === 'window' ? 0.21 : 0.91,
}))
export function structures(land: Landscape): Batch {
  const instances: Instance[] = []
  function element(
    id: string,
    material: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    instances.push({
      id: 'kit_' + id,
      mesh: 'kit',
      surface: 'local_' + material,
      position: [x, y, z],
      scale: [w, h, d],
    })
  }
  const {
    minXZ: [left, near],
    maxXZ: [right, far],
    y: base,
  } = land.pad
  element(
    'pad',
    'concrete',
    (left + right) / 2,
    base - 0.12,
    (near + far) / 2,
    right - left,
    0.24,
    far - near,
  )
  for (const b of land.buildings) {
    const { id, x, y, z, width: w, height: h, depth: d, bays, bayM } = b
    const west = x - w * 0.5
    element(id + 'East', 'chalk', x + w / 2 - 0.1, y + h / 2, z, 0.2, h, d)
    for (const sign of [-1, 1]) {
      element(id + 'Side' + (sign + 1), 'chalk', x, y + h / 2, z + (d - 0.22) * 0.5 * sign, w, h, 0.22)
      element(id + 'Base' + (sign + 1), 'rust', x, y + 0.42, z + (d - 0.17) * 0.5 * sign, w, 0.84, 0.28)
    }
    element(id + 'Roof', 'trim', x, y + h, z, w + 0.9, 0.36, d + 0.8)
    element(id + 'Beam', 'chalk', west, y + (h + 3) / 2, z, 0.22, h - 3, d)
    element(id + 'Canopy', 'rust', west - 1.1, y + 3.34, z, 2.6, 0.18, d + 0.26)
    for (let i = 0; i < bays; i++) {
      const at = z + bayM * (i - (bays - 1) * 0.5),
        key = id + i
      for (const sign of [-1, 1])
        element(
          key + 'Post' + (sign + 1),
          'chalk',
          west,
          y + 1.5,
          at + (sign * (bayM + 3.6)) / 4,
          0.26,
          3,
          (bayM - 3.6) / 2,
        )
      element(
        key + 'Door',
        i ? 'trim' : b.finish === 'sand' ? 'sand' : 'rust',
        west + 0.08,
        y + 1.5,
        at,
        0.13,
        3,
        3.6,
      )
      for (let j = 0; j < 3; j++)
        element(key + 'Pane' + j, 'window', west - 0.02, y + 2.13, at + (j - 1) * 1.1, 0.06, 0.43, 0.98)
      element(key + 'Light', 'window', west - 0.12, y + h - 0.9, at, 0.08, 0.7, bayM - 0.47)
      element(key + 'Column', 'trim', west - 2.09, y + 1.65, at - bayM / 2, 0.13, 3.3, 0.13)
    }
  }
  return { meshes, instances: Object.freeze(instances), surfaces, textures: [] }
}

export function planting(land: Landscape) {
  const tiles = new Map<string, Instance[]>()
  const keys = new Map<string, readonly string[]>()
  for (const site of land.sites) {
    const { x, y, z, family, scale: r, yaw } = site
    const tile = Math.floor(x / 128) + ',' + Math.floor(z / 128)
    const rows = tiles.get(tile) ?? []
    tiles.set(tile, rows)
    const id = 'site_' + keys.size
    keys.set(id, site.key)
    const k = Math.abs(Math.floor(x * 13 + z * 7)) % 3
    const plant = family === 'scrub' || family === 'grass'
    const surface = plant
      ? family === 'grass'
        ? 'dry'
        : k
          ? 'sage'
          : 'olive'
      : ['sand', 'brick', 'shale'][k]
    rows.push({
      id,
      mesh: plant ? family : 'stone' + k,
      position: [x, plant ? y : y + r * 0.18, z],
      rotation: axisRotation([0, 1, 0], yaw),
      scale: plant ? r : [r, 0.55 * r, 0.79 * r],
      surface: 'local_' + surface,
      castShadow: family !== 'gravel',
    })
  }
  let last = '',
    active: readonly Instance[] = []
  return {
    keys,
    around(x: number, z: number) {
      const i = Math.floor(x / 128),
        j = Math.floor(z / 128)
      if (last === i + ',' + j) return active
      last = i + ',' + j
      const selected: Instance[] = []
      for (const [tile, rows] of tiles) {
        const [a, b] = tile.split(',').map(Number)
        const dist = Math.max(Math.abs(a - i), Math.abs(b - j))
        if (dist <= 2) selected.push(...rows)
        else selected.push(...rows.filter((site) => site.mesh !== 'grass' && site.castShadow))
      }
      return (active = Object.freeze(selected))
    },
  }
}
