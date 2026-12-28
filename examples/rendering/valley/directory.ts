import { far } from '@everlight/rendering/features'
import {
  farSpace,
  cameraPlanes,
  sphereInFrustum,
  latheMesh,
  sphereMesh,
  extrudeMesh,
  type FarSceneInputs,
  type FarInstance,
  type FarDirectory,
  type Vec3,
  type ViewCamera,
  type Mesh,
} from '@everlight/rendering/host'
import { valleyPolicy, placement, population, height, random } from './input'

const { cell, side, perCell, seed } = valleyPolicy
const edge = side / 2
const baseId = (x: number, z: number) => ((z + edge) * side + x + edge) * perCell
const envelope = 53 + 92 + 4 // |height| <= sum of the three harmonic amplitudes
const largest = 3
type Pair = readonly [number, number]
type Tile = readonly [level: number, x: number, z: number]
const parse = (key: string) => key.split(':').map(Number) as unknown as Tile
const sourceId = 'valley.placements'
const group = {
  id: 'valley',
  source: sourceId,
  appearance: 'canopy',
  coverage: 'needles',
  errorPx: 0.75,
  maxCoverDelta: 0.02,
  maxLightDelta: 0.03,
  proxy: true,
  protect: 'none',
} as const
const original: farSpace.SpaceCandidate = {
  form: 'original',
  pages: [],
  errorM: 0,
  areaDelta: 0,
  lightDelta: 0,
}
const brick: farSpace.SpaceCandidate = { ...original, form: 'voxel' }
const image: farSpace.SpaceCandidate = {
  ...original,
  form: 'impostor',
  errorM: 2 * largest,
  areaDelta: 1,
  lightDelta: 1,
}
const leafForms = [original, brick, image]
const bound = (level: number) => Math.SQRT1_2 * cell * 2 ** level + envelope + largest
const aggregates = Array.from({ length: 9 }, (_, l): readonly farSpace.SpaceCandidate[] => [
  {
    form: 'proxy',
    pages: [],
    errorM: 2 * bound(l),
    areaDelta: 1,
    lightDelta: 1,
  },
])

/** Stable aligned addresses. Four roots straddle zero. No object arrays are allocated
 * for the 100 million leaves of the procedural population. */
function directory(removed: number | null) {
  const deleted = removed === null ? null : placement(removed)
  const build = (level: number, x: number, z: number): farSpace.SpaceNode => {
    const width = cell * 2 ** level
    const id = level + ':' + x + ':' + z
    const center: Vec3 = [(x + 0.5) * width, 0, (z + 0.5) * width]
    const radius = bound(level)
    if (!level) {
      const start = baseId(x, z)
      const count =
        perCell - Number(deleted !== null && deleted.id >= start && deleted.id < start + perCell)
      return { id, center, radius, count, candidates: leafForms }
    }
    const children: farSpace.SpaceNode[] = []
    for (let k = 0; k < 4; k++) {
      const i = 2 * x + (k & 1),
        j = 2 * z + (k >> 1),
        cells = 2 ** (level - 1)
      if ((i + 1) * cells <= -edge || i * cells >= edge || (j + 1) * cells <= -edge || j * cells >= edge)
        continue
      children.push(build(level - 1, i, j))
    }
    const count = children.reduce((s, c) => s + c.count, 0)
    // Border nodes and ancestors of an edit must descend. They have no valid full proxy.
    const candidates = count === perCell * 4 ** level ? aggregates[level] : []
    return { id, center, radius, count, children, candidates }
  }
  const l = Math.ceil(Math.log2(edge))
  return [build(l, -1, -1), build(l, 0, -1), build(l, -1, 0), build(l, 0, 0)]
}

/** Independent original-sphere count. Accept a complete 128 m cell only when
 * even its farthest content, including the height envelope, passes every plane.
 * Only boundary cells need the 400 individual source positions. */
export function valleyFrustum(camera: ViewCamera, size: Pair, removed: number | null = null) {
  const planes = cameraPlanes(camera, size[0] / size[1])
  const [cx, cy, cz] = camera.position
  const pads = planes.map(
    ([a, b, c]) => ((Math.abs(a) + Math.abs(c)) * cell) / 2 + Math.abs(b) * envelope + largest,
  )
  let count = 0,
    enumerated = 0
  for (let z = -edge; z < edge; z++)
    cellLoop: for (let x = -edge; x < edge; x++) {
      const dx = (x + 0.5) * cell - cx,
        dz = (z + 0.5) * cell - cz
      let inside = true
      for (let k = 0; k < planes.length; k++) {
        const [a, b, c, d] = planes[k]
        if (!a && !b && !c) continue
        const t = a * dx - b * cy + c * dz + d
        if (t < -pads[k]) continue cellLoop
        if (t < pads[k]) inside = false
      }
      const first = baseId(x, z)
      if (inside) {
        count += perCell - Number(removed !== null && removed >= first && removed < first + perCell)
        continue
      }
      for (let id = first; id < first + perCell; id++) {
        if (id === removed) continue
        const p = placement(id)
        enumerated++
        if (sphereInFrustum(planes, [p.x - cx, p.y - cy, p.z - cz], p.radius)) count++
      }
    }
  return { count, enumerated, population: population - Number(removed !== null) }
}

type Eye = farSpace.SpaceEye
const importance = (eye: Eye) => {
  const [cx, , cz] = eye.camera.position
  const eyeHeight = eye.size[1]
  const reach =
    eye.camera.projection === 'orthographic'
      ? 1
      : Math.min(3, ((eyeHeight / 1080) * Math.tan(Math.PI / 6)) / Math.tan(eye.camera.fov / 2))
  const radius = 2300 * Math.sqrt(reach)
  const project = farSpace.spaceProjection(eye)
  const detail = new Map<string, number>()
  const rows: { id: string; d: number }[] = []
  for (
    let j = Math.max(-edge, Math.floor((cz - radius) / cell));
    j <= Math.min(edge - 1, Math.floor((cz + radius) / cell));
    j++
  )
    for (
      let i = Math.max(-edge, Math.floor((cx - radius) / cell));
      i <= Math.min(edge - 1, Math.floor((cx + radius) / cell));
      i++
    ) {
      const x = cell * (i + 0.5),
        z = cell * (j + 0.5)
      const d = Math.hypot(x - cx, z - cz)
      if (d > radius || !project({ center: [x, 0, z], radius: bound(0) }).visible) continue
      rows.push({ id: '0:' + i + ':' + j, d })
    }
  rows.sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1))
  // Cap only the direct expansion. Every other cell retains a complete proxy. The
  // true screen error of uncalibrated representatives is explicitly over budget.
  const limit = Math.min(rows.length, 370)
  for (let i = 0; i < limit; i++) {
    const { id, d } = rows[i]
    detail.set(id, d < 500 || i < limit * 0.81 ? 0 : i < limit * 0.91 ? 1 : 2)
  }
  // Earliest unsupported distance. Never split a parent unless every child can be drawn.
  const cutoff = limit ? rows[limit - 1].d : 0
  return {
    refine(node: farSpace.SpaceNode) {
      const [l] = parse(node.id)
      const distance = Math.hypot(node.center[0] - cx, node.center[2] - cz)
      if (l === 1) {
        const children = node.children!
        return children.some((c) => detail.has(c.id))
      }
      return l > 3 || distance - node.radius < Math.max(cutoff, 2000 * 2 ** l * Math.sqrt(reach))
    },
    allowed(node: farSpace.SpaceNode, c: farSpace.SpaceCandidate) {
      if (c.form === 'proxy') return true
      const pick = detail.get(node.id) ?? 0
      // Inside or across the near plane, keep triangles for the complete range.
      const safe = eye.camera.projection !== 'orthographic' && project(node).zMin > eye.camera.near
      return c.form === (!safe || pick === 0 ? 'original' : pick === 1 ? 'voxel' : 'impostor')
    },
  }
}

export function models() {
  // All vertices lie inside the declared source sphere centred at the placement.
  const pine = latheMesh('pine', {
    points: [
      [0.045, 0],
      [0.045, 0.13],
      [0.34, 0.15],
      [0.16, 0.45],
      [0.275, 0.39],
      [0.12, 0.65],
      [0.19, 0.6],
      [0.002, 0.998],
    ],
    segments: 6,
  })
  const roof = extrudeMesh('roof', {
    points: [
      [-0.61, 0],
      [0.61, 0],
      [0.61, 0.32],
      [0, 0.64],
      [-0.61, 0.32],
    ],
    length: 0.91,
  })
  const rock = sphereMesh('rock', { segments: 6, radius: 0.86 })
  return { pine, roof, rock }
}
type Site = ReturnType<typeof placement>
type Species = Site['species']
function material(p: Site): Vec3 {
  const k = 0.82 + 0.36 * random(p.id + 111)
  return p.species === 'pine'
    ? [0.043 * k, 0.105 * k, 0.058 * k]
    : p.species === 'rock'
      ? [0.19 * k, 0.18 * k, 0.155 * k]
      : [0.32 * k, 0.129 * k, 0.063 * k]
}

type Options = Readonly<{
  removed?: number | null
  revision?: number
  terrain?: 'compact' | 'full' | 'off'
}>
/** Intended for a native temporal frame. Publish a new immutable source revision on an edit. */
export function valleyInputs(program: string, options: Options = {}): FarSceneInputs {
  const removed = options.removed ?? null
  const revision = options.revision ?? (removed === null ? 1 : 2)
  const roots = directory(removed)
  const model = models()
  const bricks = {
    pine: farSpace.bakeBrick(model.pine),
    rock: farSpace.bakeBrick(model.rock),
    roof: farSpace.bakeBrick(model.roof),
  }
  const cache = farSpace.tileCache()
  const terrain = {
    id: 'valleyBed',
    source: 'valley.elevation',
    appearance: 'canopy',
    stepM: options.terrain !== 'compact' ? 0.125 : 0.5,
    levels: options.terrain !== 'compact' ? 13 : 12,
    quads: options.terrain !== 'compact' ? 256 : 128,
    errorPx: 0.75,
  } as const
  const windows = new Map<string, { clip: ReturnType<typeof farSpace.createClipmap>; mesh?: Mesh }>()
  const features = [
    far.frame({
      cellM: cell,
      maxLeaf: 512,
      history: 'local',
      transition: 'stochastic',
      frames: 8,
      samples: 'field',
    }),
    far.sampling({ id: 'field', seed, spatial: 'blue', temporal: 'stbn', sequence: 'rank.v1' }),
    far.coverage({ id: 'needles', mode: 'hashed', mip: 'area', samples: 'field' }),
    far.appearance({
      id: 'canopy',
      material: program,
      normals: 'slopeMoments',
      micro: 'normal',
      samples: 'field',
      lighting: 'all',
      glints: true,
    }),
    far.group(group),
    far.voxel({ id: 'valleyBricks', group: group.id, brick: 8, directions: 64 }),
    far.impostor({ id: 'valleyViews', group: group.id, texels: 64, layers: 2 }),
  ]
  const directories: FarDirectory[] = [
    {
      owner: group.id,
      gpuFrontier: true,
      source: { key: sourceId, revision, manifest: 'valley.4083.' + (removed ?? 'all') },
      roots,
      pages: new Map(),
      policy: group,
      visibility: (_, eye) => importance(eye),
    },
  ]
  if (options.terrain !== 'off') {
    features.push(far.clipmap(terrain))
    directories.push({
      owner: terrain.id,
      source: { key: terrain.source, revision: 1, manifest: 'height.v1' },
      roots: [
        {
          id: 'bed',
          center: [0, 0, 0],
          radius: 100000,
          count: 1,
          candidates: [{ form: 'ring', pages: [], errorM: 2 * envelope, areaDelta: 1, lightDelta: 1 }],
        },
      ],
      pages: new Map(),
      policy: group,
    })
  }
  const proxy = canopies()
  const sampled = new Map<string, readonly FarInstance[]>()
  function originalRows(
    i: number,
    j: number,
    form: 'original' | 'voxel' | 'impostor',
    camera: ViewCamera,
  ) {
    const tile =
      form === 'impostor'
        ? farSpace
            .directionTiles([
              camera.position[0] - (i + 0.5) * cell,
              camera.position[1],
              camera.position[2] - (j + 0.5) * cell,
            ])
            .sort((a, b) => b.weight - a.weight)[0].tile
        : -1
    const first = baseId(i, j)
    const key = first + ':' + form + ':' + tile
    const prior = sampled.get(key)
    if (prior) return prior
    const asset = (species: Species) =>
      form === 'voxel'
        ? bricks[species]
        : form === 'impostor'
          ? cache.get(bricks[species], 1, species, 1, tile, 64, 2)
          : model[species]
    const variants = { pine: asset('pine'), rock: asset('rock'), roof: asset('roof') }
    const rows: FarInstance[] = []
    for (let id = first; id < first + perCell; id++) {
      if (id === removed) continue
      const p = placement(id)
      rows.push({
        asset: variants[p.species],
        original: model[p.species],
        key: String(id),
        position: [p.x, p.y, p.z],
        scale: p.radius,
        color: material(p),
        roughness: p.species === 'rock' ? 0.43 : 0.72,
        variance: 0.007,
      })
    }
    if (sampled.size >= 512) sampled.delete(sampled.keys().next().value!)
    sampled.set(key, rows)
    return rows
  }
  return {
    features,
    directories,
    execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
    payload(draw, ctx) {
      if (draw.form === 'ring') {
        const key = ctx.display!.view
        const current = windows.get(key) ?? { clip: farSpace.createClipmap(terrain, height) }
        const [x, , z] = ctx.camera.position
        if (current.clip.update(x, z) || !current.mesh) current.mesh = current.clip.mesh('valleyBed')
        windows.set(key, current)
        return [
          {
            asset: current.mesh,
            position: [0, 0, 0],
            color: [0.135, 0.103, 0.062],
            roughness: 0.79,
            variance: 0.012,
          },
        ]
      }
      const [l, i, j] = parse(draw.node)
      if (draw.form === 'proxy') return proxy(l, i, j)
      if (draw.form === 'original' || draw.form === 'voxel' || draw.form === 'impostor')
        return originalRows(i, j, draw.form, ctx.camera)
      throw RangeError('Unsupported valley geometry')
    },
  }
}

/** Aggregate footprint over one connected source range. Each facet inherits
 * cover and colour from a stratified source sample. The uncalibrated discrepancy
 * remains an explicit overLimit record, never a direct original ID. */
function canopies() {
  const cache = new Map<string, readonly FarInstance[]>()
  return (level: number, i: number, j: number) => {
    const key = level + ':' + i + ':' + j
    const found = cache.get(key)
    if (found) return found
    const cells = 2 ** level,
      width = cell * cells,
      ox = (i + 0.5) * width,
      oz = (j + 0.5) * width
    const m = 4,
      n = m + 1
    const positions = new Float32Array(n * n * 3),
      normals = new Float32Array(positions.length),
      indices = new Uint32Array(m * m * 6)
    let at = 0
    let red = 0,
      green = 0,
      blue = 0,
      cover = 0
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) {
        const u = x / m,
          v = z / m
        const px = (u - 0.5) * width,
          pz = (v - 0.5) * width
        const a = height(ox + px, oz + pz)
        const k = z * n + x
        const first = baseId(
          i * cells + Math.min(cells - 1, Math.floor(u * cells)),
          j * cells + Math.min(cells - 1, Math.floor(v * cells)),
        )
        const owner = placement(first + Math.floor(perCell * random(first + k)))
        const [r, g, b] = material(owner)
        const radius = owner.radius * (owner.species === 'pine' ? 0.34 : 0.78)
        const area = Math.PI * radius * radius
        cover += area
        red += r * area
        green += g * area
        blue += b * area
        positions.set([px, a + owner.radius * (owner.species === 'pine' ? 0.7 : 0.4), pz], 3 * k)
        const nx = height(ox + px - 1, oz + pz) - height(ox + px + 1, oz + pz)
        const nz = height(ox + px, oz + pz - 1) - height(ox + px, oz + pz + 1)
        const norm = Math.hypot(nx, 2, nz)
        normals.set([nx / norm, 2 / norm, nz / norm], 3 * k)
        if (x < m && z < m) {
          indices.set([k, k + n, k + 1, k + 1, k + n, k + n + 1], at)
          at += 6
        }
      }
    const asset = { id: 'crowns' + key, positions, normals, indices }
    const rows: FarInstance[] = [
      {
        asset,
        key,
        position: [ox, 0, oz],
        color: [red / cover, green / cover, blue / cover],
        coverage: Math.min(1, (perCell * cover) / (n * n * cell * cell)),
        roughness: 0.71,
        variance: 0.024,
      },
    ]
    if (cache.size >= 16384) cache.delete(cache.keys().next().value!)
    cache.set(key, rows)
    return rows
  }
}
