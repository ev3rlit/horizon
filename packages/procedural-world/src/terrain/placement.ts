import { z } from 'zod'
import { jitteredGrid, resolveModelSites, type ModelSite } from 'everlight-engine/modeling'
import { collection, compile, execute, inputs, fields, lookup, math } from 'everlight-engine/operation'
import { compileScatter, latticeRandom, sampleRaster } from '@everlight/rendering/features'
import type { Site, Obstacle } from '../terrain.js'
import { makeLocator, padDistance, type Graded } from './grade.js'
import { channel, type Basin } from './basin.js'
import { mainRoad, fail, read, type Alignment } from './roads.js'

type Rule = { families: string[]; spacingM: number }
const schema = {
  bounds: z.object({ minX: z.number(), minZ: z.number(), maxX: z.number(), maxZ: z.number() }),
}
function competitors(
  args: Alignment,
  seed: number,
  spacing: number,
  near: boolean,
  locate: ReturnType<typeof makeLocator>,
) {
  const { bounds } = inputs(schema)
  const spread = Math.max(near ? 13 : 78, spacing)
  const grid = jitteredGrid(bounds, {
    spacing: spread,
    seed: channel(seed, near ? 'verge@1' : 'jitter@1'),
  })
  const kind = channel(seed, 'variety@1')
  const plan = read(
    compile(
      collection.map(grid, (p) => {
        const i = lookup(p, 'i'),
          j = lookup(p, 'j')
        return fields({ i, j, x: lookup(p, 'x'), z: lookup(p, 'z'), roll: math.keyedRandom(i, j, kind) })
      }),
      { inputs: schema },
    ),
  )
  // Offsets move the engineering surfaces through a fixed population.
  const xs = args.anchors.map((a) => a.xyz[0]),
    zs = args.anchors.map((a) => a.xyz[2])
  const area = {
    minX: Math.min(...xs) - 220,
    maxX: Math.max(...xs) + 220,
    minZ: Math.min(...zs) - 80,
    maxZ: Math.max(...zs) + 80,
  }
  if (
    (Math.ceil((area.maxX - area.minX) / spread) + 2) *
      (Math.ceil((area.maxZ - area.minZ) / spread) + 2) >
    16384
  )
    fail('budget', 'global site candidates', 'sites')
  const all = read(execute(plan, { inputs: { bounds: area } }))
  return all
    .filter((p) => (locate(p.x, p.z)?.d ?? Infinity) < 26 === near)
    .map((p) => ({ ...p, ordinal: near ? '1' : '0' }))
}

export function distribute(g: Graded, land: Basin, args: Alignment, rule: Rule, seed: number) {
  const sites: Site[] = [],
    obstacles: Obstacle[] = []
  const variation = channel(seed, 'variation@1')
  const { main, side } = g
  const clearance = (x: number, z: number) => {
    const m = g.locateMain(x, z),
      a = g.locateSide(x, z)
    const start = main.anchors[0],
      end = main.anchors.at(-1)!
    return Math.min(
      (m?.d ?? 100) - main.laneM - main.shoulderM,
      (a?.d ?? 100) - side.laneM - side.shoulderM,
      padDistance(g.pad, x, z),
      Math.hypot(x - start.x, z - start.z) - 18,
      Math.hypot(x - end.x, z - end.z) - 18,
    )
  }
  const reference = args.anchors.some((a) => a.offsetM)
    ? mainRoad({ ...args, anchors: args.anchors.map((p) => ({ ...p, offsetM: 0 })) }, main)
    : main
  const locate = makeLocator(reference, 40)
  const list = [
    ...competitors(args, seed, rule.spacingM, false, locate),
    ...competitors(args, seed, rule.spacingM, true, locate),
  ]
  if (list.length > 1024) fail('budget', 'global site candidates', 'sites')
  const candidates = list.map(({ x, z, i, j, roll, ordinal }): ModelSite => {
    const family = roll < 0.27 ? 'boulder' : 'scrub'
    const allowed =
      rule.families.includes(family) &&
      clearance(x, z) > (family === 'boulder' ? 4 : 1) &&
      g.ground(x, z).normal[1] > 0.58 &&
      sampleRaster(land.area, x, z) < 180000
    return {
      key: ['sites', family, String(i), String(j), ordinal],
      x,
      z,
      i,
      j,
      priority: family === 'boulder' ? 2 : 1,
      ...(allowed ? {} : { excluded: 'forbidden' as const }),
    }
  })
  const cut = String(seed)
  const decisions = read(
    resolveModelSites([{ id: 'basin', cut, candidates }], {
      regions: ['basin'],
      cut,
      spacing: rule.spacingM,
      budget: 1024,
    }),
  )
  // The visible bed is recessed beneath the road mesh. Seat small props in
  // both the coarse ground and the fine window so they never hover as it moves.
  const support = (x: number, z: number) => Math.min(g.visible(x, z), sampleRaster(g.raster, x, z))
  const occupied = new Map<string, Site[]>()
  const tile = (x: number, z: number) => Math.floor(x / 8) + ',' + Math.floor(z / 8)
  for (const d of decisions) {
    if (d.reason !== 'selected') continue
    const { x, z, i, j } = d.site,
      key = d.site.key as string[]
    const family = key[1] as Site['family']
    const [size, yaw] = latticeRandom(i, 0, j, variation)
    const scale = family === 'boulder' ? 0.8 + 2.8 * size : 0.62 + size * 0.9
    const y = support(x, z),
      site = { key, family, x, z, y, scale, yaw: yaw * Math.PI * 2 }
    sites.push(site)
    const bucket = tile(x, z)
    if (!occupied.has(bucket)) occupied.set(bucket, [])
    occupied.get(bucket)!.push(site)
    if (family === 'boulder')
      obstacles.push({
        key,
        minX: x - scale,
        minY: y - scale * 0.3,
        minZ: z - scale,
        maxX: x + scale,
        maxY: y + scale * 0.8,
        maxZ: z + scale,
      })
  }
  const free = (x: number, z: number) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        if (
          occupied
            .get(tile(x + i * 8, z + j * 8))
            ?.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.scale + 0.2) ** 2)
        )
          return false
      }
    return true
  }
  // Partition into horizontal strips; queries include a halo, but only a point's
  // owner emits it. Neither view distance nor camera position changes identity.
  const bounds = new Map<number, [number, number]>()
  for (const road of [main, side])
    for (const p of road.sections) {
      const start = Math.floor((p.z - 32) / 64),
        end = Math.floor((p.z + 32) / 64)
      for (let j = start; j <= end; j++) {
        const [lo, hi] = bounds.get(j) ?? [Infinity, -Infinity]
        bounds.set(j, [Math.min(lo, p.x - 33), Math.max(hi, p.x + 33)])
      }
    }
  for (const family of ['grass', 'gravel'] as const) {
    if (!rule.families.includes(family)) continue
    const grass = family === 'grass',
      name = grass ? 'verge' : 'shoulder'
    const plan = read(
      compileScatter({
        id: family,
        mesh: family,
        surface: family,
        revision: 1,
        spacing: grass ? 2.7 : 2.1,
        seed: channel(seed, family + '@1'),
        density: grass ? 0.45 : 0.35,
        minDistance: grass ? 0.65 : 0.3,
        eligibility: name,
      }),
    )
    const eligible = (_: string, x: number, z: number) => {
      const clear = clearance(x, z)
      if (clear < 0.24 || clear > (grass ? 27 : 4.2) || !free(x, z)) return false
      if (!grass) return true
      const [cover] = latticeRandom(Math.floor(x / 11), 1, Math.floor(z / 11), variation)
      return cover > 0.22 && sampleRaster(land.area, x, z) < 150000
    }
    const ground = { height: support, normal: (x: number, z: number) => g.ground(x, z).normal }
    for (const [row, [minX, maxX]] of bounds) {
      const area = { minX, maxX, minZ: row * 64, maxZ: (row + 1) * 64 }
      const placements = read(plan.place(area, { ground, eligible }))
      for (const p of placements) {
        const [, i, j] = p.id.split(':'),
          [x, y, z] = p.position
        const [size, yaw] = latticeRandom(+i, grass ? 2 : 3, +j, variation)
        sites.push({
          key: ['sites', family, i, j, '0'],
          x,
          y,
          z,
          family,
          scale: grass ? 0.35 + 0.53 * size : 0.055 + 0.18 * size,
          yaw: yaw * Math.PI * 2,
        })
      }
    }
  }
  return { sites, obstacles, decisions }
}
