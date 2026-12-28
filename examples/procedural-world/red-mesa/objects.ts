import {
  boxMesh,
  mergeMeshes,
  sheetMesh,
  type MeshPart,
  displacedSphereMesh,
  axisRotation,
  type Instance,
  type Mesh,
  type Surface,
  type Vec3,
} from '@everlight/rendering/host'
import { sampleRaster, withLevels } from '@everlight/rendering/features'
import type { Landscape } from '@everlight/procedural-world/terrain'
import type { Batch } from './paving'

/** Bent leaves and flower stalks share a root. Thin the same fan at distance. */
function plant(id: string, brush: boolean, variety = 0): Mesh {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  let seed = brush ? 890 + variety * 421 : 813
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const leaves = brush ? 136 : 64
  // Each cluster has a windward lean and one shared stem. Interleaving
  // clusters keeps all roots represented at the coarsest indexed level.
  const shape = brush ? [0.93, 0.69, 1.08][variety] : 0.83
  const clumps = Array.from({ length: brush ? 13 : 7 }, (_, i) => {
    const a = i * 2.39996323,
      spread = i ? 0.14 + 0.21 * rand() : 0.02
    const height = shape * (0.92 - spread) * (0.7 + rand() * 0.39)
    return { x: Math.cos(a) * spread, z: Math.sin(a) * spread, height }
  })
  for (let i = 0; i < leaves; i++) {
    const a = i * 2.39996323,
      dx = Math.cos(a),
      dz = Math.sin(a)
    const { x, z, height } = clumps[i % clumps.length]
    const stalk = i < clumps.length
    const h = height * (stalk ? 1.1 : 0.69 + rand() * 0.45)
    const width = (brush ? 0.026 : 0.008) * (0.65 + rand())
    const r = stalk ? 0.018 : 0.07 + rand() * 0.145
    const j = positions.length / 3,
      shade = 0.57 + rand() * 0.53
    for (const t of [0, 0.62, 1]) {
      const reach = t * t * r,
        lean = t * (1.6 - 0.6 * t)
      const brightness = shade * (0.24 + 0.76 * t)
      for (const sign of [-1, 1]) {
        const w = sign * width * (stalk ? 0.56 : t === 1 ? 0.06 : t === 0 ? 0.27 : 1)
        positions.push(
          x * lean + dx * reach - w * dz + 0.044 * t,
          h * t - 0.072,
          z * lean + dz * reach + w * dx,
        )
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
const unit = boxMesh('kit')
const meshes: Mesh[] = [
  mergeMeshes(
    'shutter',
    Array.from({ length: 10 }, (_, i) => ({
      mesh: unit,
      position: [0, (i + 0.5) / 10 - 0.5, 0] as Vec3,
      scale: [0.094, 0.095, 0.978] as Vec3,
    })),
  ),
  plant('scrub', true),
  plant('scrub1', true, 1),
  plant('scrub2', true, 2),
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
  concrete: [0.27, 0.238, 0.207],
  rib: [0.364, 0.311, 0.254],
  seal: [0.023, 0.019, 0.016],
  metal: [0.19, 0.175, 0.152],
  joint: [0.127, 0.107, 0.087],
  ochre: [0.72, 0.42, 0.082],
}
const surfaces: Surface[] = Object.entries(pigment).map(([id, c]) => ({
  id: 'local_' + id,
  program: 'standard',
  baseColor: [...c, 1],
  metallic: id === 'window' ? 0.36 : id === 'metal' ? 0.69 : 0,
  roughness: id === 'window' ? 0.21 : id === 'metal' ? 0.47 : 0.91,
}))
export function structures(land: Landscape): Batch {
  const instances: Instance[] = []
  const ready: Mesh[] = [...meshes]
  // Only the doors change finish independently. Batch all other construction
  // by building and material with the host tessellator.
  function assembly(id: string, position: Vec3) {
    const groups = new Map<string, MeshPart[]>()
    function box(material: string, x: number, y: number, z: number, w: number, h: number, d: number) {
      const parts = groups.get(material) ?? []
      parts.push({ mesh: unit, position: [x, y, z], scale: [w, h, d] })
      groups.set(material, parts)
    }
    function finish() {
      for (const [material, parts] of groups) {
        const name = 'kit_' + id + '_' + material
        ready.push(mergeMeshes(name, parts))
        instances.push({ id: name, mesh: name, surface: 'local_' + material, position })
      }
    }
    return { box, finish }
  }
  const {
    minXZ: [left, near],
    maxXZ: [right, far],
    y: base,
  } = land.pad
  const width = right - left,
    depth = far - near
  const apron = assembly('pad', [left, base, near])
  apron.box('concrete', width * 0.5, -0.15, depth * 0.5, width, 0.3, depth)
  // Expansion joints and inset drainage grates. Keep the court clear.
  const nx = Math.ceil(width / 5),
    nz = Math.ceil(depth / 5)
  for (let i = 1; i < nx; i++)
    apron.box('joint', (width * i) / nx, -0.005, depth / 2, 0.026, 0.014, depth)
  for (let i = 1; i < nz; i++)
    apron.box('joint', width / 2, -0.004, (depth * i) / nz, width, 0.014, 0.026)
  apron.finish()
  const sides = [
    [-1, -1],
    [-1, 1],
    [1, 1],
    [1, -1],
  ]
  const skirt = sides.map(([a, b], i) => {
    const [c, d] = sides[(i + 1) % 4]
    return {
      mesh: sheetMesh('apron' + i, {
        columns: Math.ceil(a === c ? depth : width),
        rows: 3,
        at(u, v) {
          const x = width * 0.5 + (a + (c - a) * u) * (width * 0.5 + 1.25 * v)
          const z = depth * 0.5 + (b + (d - b) * u) * (depth * 0.5 + 1.25 * v)
          const floor =
            Math.min(land.visible(x + left, z + near), sampleRaster(land.raster, x + left, z + near)) -
            base
          const taper = Math.max(0, v)
          return [x, Math.min(-0.008 * taper, (floor - 0.08) * taper), z]
        },
      }),
    }
  })
  ready.push(mergeMeshes('pad_apron', skirt))
  instances.push({
    id: 'pad_apron',
    mesh: 'pad_apron',
    surface: 'local_concrete',
    position: [left, base, near],
  })
  for (const b of land.buildings) {
    const { id, x, y, z, width: w, height: h, depth: d, bayM } = b
    const west = x - w / 2
    const { box, finish } = assembly(id, [west, y, z])
    const opening = b.modules[0].height
    box('chalk', w - 0.1, h / 2, 0, 0.2, h, d)
    for (const sign of [-1, 1]) {
      box('chalk', w / 2, h / 2, (sign * (d - 0.22)) / 2, w, h, 0.22)
      box('rust', w / 2, 0.42, (sign * (d - 0.17)) / 2, w, 0.84, 0.28)
      for (let j = 0.3; j < w; j += 0.36)
        box('rib', j, (h + 0.84) / 2, sign * d * 0.5, 0.048, h - 0.84, 0.065)
      box('metal', 0.37, h / 2, sign * (d * 0.5 + 0.06), 0.11, h, 0.11)
    }
    box('trim', w / 2, h, 0, w + 0.86, 0.29, d + 0.8)
    box('metal', -0.43, h - 0.15, 0, 0.074, 0.12, d + 0.8)
    // A weather hood and screened roof vents.
    for (const x of [w * 0.3, w * 0.72]) {
      box('trim', x, h + 0.23, 0, 2.24, 0.2, 3.4)
      box('rib', x, h + 0.72, 0, 2, 0.82, 3)
      for (let j = 0; j < 5; j++) box('metal', x - 1, h + 0.49 + 0.12 * j, 0, 0.04, 0.057, 2.62)
    }
    const lintel = h - opening
    box('chalk', 0, h - lintel / 2, 0, 0.24, lintel, d)
    box('rust', -1.1, 3.34, 0, 2.6, 0.15, d + 0.26)
    box('brick', -2.36, 3.29, 0, 0.08, 0.27, d + 0.23)
    const windowH = Math.min(0.78, Math.max(0.14, lintel - 0.81))
    const windowY = h - 0.47 - windowH * 0.5
    for (let j = -d / 2 + 0.16; j < d / 2; j += 0.29)
      box('rib', -0.129, h - lintel / 2, j, 0.038, lintel - 0.14, 0.043)
    // Any remainder between the modules and the return walls is solid.
    const margin = (d - b.modules.length * bayM) / 2
    if (margin > 0.001)
      for (const sign of [-1, 1])
        box('chalk', 0, opening / 2, (sign * (d - margin)) / 2, 0.26, opening, margin)
    for (const [i, module] of b.modules.entries()) {
      const { width, height, finish: paint } = module
      const at = module.centerZ - z
      const post = (bayM - width) / 2
      for (const sign of [-1, 1]) {
        const jamb = at + (sign * (width + post)) / 2
        box('chalk', 0.075, height / 2, jamb, 0.41, height, post)
        box('brick', -0.134, 0.37, jamb, 0.04, 0.74, post)
        box('metal', -0.12, height / 2, at + sign * (width / 2 + 0.016), 0.11, height, 0.102)
      }
      const material = paint === 'oxide' ? 'rust' : Object.hasOwn(pigment, paint) ? paint : 'trim'
      instances.push({
        id: 'kit_' + id + '_' + i + '_door',
        mesh: 'shutter',
        surface: 'local_' + material,
        position: [west + 0.18, y + height / 2, module.centerZ],
        scale: [1, height, width],
        tags: module.key,
      })
      box('seal', 0.22, height / 2, at, 0.06, height, width)
      for (let j = -1; j <= 1; j++) {
        const pane = at + j * width * 0.305
        box('seal', 0.119, 2.13, pane, 0.065, 0.51, width * 0.28)
        box('window', 0.081, 2.13, pane, 0.031, 0.4, width * 0.25)
      }
      box('metal', 0.086, 0.35, at, 0.058, 0.075, 0.48)
      box('seal', -0.16, windowY, at, 0.09, windowH + 0.12, bayM - 0.44)
      box('window', -0.21, windowY, at, 0.028, windowH, bayM - 0.6)
      for (let j = -1; j <= 1; j++)
        box('metal', -0.237, windowY, at + (j * (bayM - 0.6)) / 4, 0.041, windowH, 0.046)
      const column = at - bayM / 2
      box('trim', -2.09, 1.65, column, 0.13, 3.3, 0.13)
      box('metal', -1.12, 3.18, column, 2.29, 0.18, 0.13)
      for (const y of [0.46, 0.7]) box('ochre', -2.09, y, column, 0.14, 0.1, 0.14)
      box('concrete', -2.09, 0.12, column, 0.28, 0.24, 0.29)
      // Painted guides stay within the surveyed footprint of the canopy.
      box('ochre', -1.18, 0.005, at - width / 2 - 0.08, 2.3, 0.005, 0.09)
      box('metal', -0.33, 0.006, at, 0.4, 0.006, width - 0.07)
      for (let k = 0; k < 12; k++)
        box('seal', -0.33, 0.01, at + width * ((k + 0.5) / 12 - 0.5), 0.33, 0.003, 0.063)
    }
    finish()
  }
  return { meshes: ready, instances: Object.freeze(instances), surfaces, textures: [] }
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
      mesh: family === 'scrub' && k ? 'scrub' + k : plant ? family : 'stone' + k,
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
