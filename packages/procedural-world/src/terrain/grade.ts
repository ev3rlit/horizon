import { createRaster, resampleRaster, gridOf, type Raster } from '@everlight/rendering/features'
import { clamp, mix, smooth, profile, sectionPoint, fail, type Road } from './roads.js'
import type { Basin } from './basin.js'

export type Pad = { minXZ: number[]; maxXZ: number[]; y: number }
type Grade = { cutRun: number; fillRun: number; tieLimitM: number; culvertDiameterM: number }
export type GroundSample = {
  height: number
  normal: [number, number, number]
  surface: 'asphalt' | 'gravel' | 'soil' | 'yard'
  key: string[]
  s: number
  t: number
}
export type Distance = { s: number; t: number; d: number }
const key = (x: number, z: number) => Math.floor(x / 32) * 65536 + Math.floor(z / 32)

// Index short runs of stations. The key is only a lookup accelerator; signed
// offsets and section identity come from the continuous road in world space.
export function makeLocator(road: Road, reach: number) {
  const { sections } = road
  const buckets = new Map<number, number[]>()
  const stride = 8
  for (let i = 0; i < sections.length - 1; i += stride) {
    const p = sections[i],
      r = reach + stride + 1
    for (let x = Math.floor((p.x - r) / 32); x <= Math.floor((p.x + r) / 32); x++)
      for (let z = Math.floor((p.z - r) / 32); z <= Math.floor((p.z + r) / 32); z++) {
        const k = x * 65536 + z
        if (!buckets.has(k)) buckets.set(k, [])
        buckets.get(k)!.push(i)
      }
  }
  return (x: number, z: number): Distance | undefined => {
    const rows = buckets.get(key(x, z))
    if (!rows) return
    let best = reach * reach,
      index = -1
    for (const i of rows) {
      const a = sections[i],
        d = (x - a.x) ** 2 + (z - a.z) ** 2
      if (d < best) {
        best = d
        index = i
      }
    }
    if (index < 0) return
    let s = 0,
      t = 0
    best = Infinity
    for (let i = Math.max(0, index - stride); i < Math.min(sections.length - 1, index + stride); i++) {
      const a = sections[i],
        b = sections[i + 1],
        dx = b.x - a.x,
        dz = b.z - a.z
      const f = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1)
      const rx = x - a.x - f * dx,
        rz = z - a.z - f * dz,
        d = rx * rx + rz * rz
      if (d < best) {
        best = d
        s = mix(a.s, b.s, f)
        t = (rz * dx - rx * dz) / Math.sqrt(dx * dx + dz * dz)
      }
    }
    return { s, t, d: Math.sqrt(best) }
  }
}
export function padDistance(pad: Pad, x: number, z: number) {
  return Math.hypot(
    Math.max(0, pad.minXZ[0] - x, x - pad.maxXZ[0]),
    Math.max(0, pad.minXZ[1] - z, z - pad.maxXZ[1]),
  )
}

export function gradeLand(
  land: Basin,
  main: Road,
  side: Road,
  pad: Pad,
  grade: Grade,
  crown: number,
  junctionS: number,
) {
  const original = land.original
  const reach = Math.max(main.laneM + main.shoulderM + grade.tieLimitM + 1, 70)
  const locateMain = makeLocator(main, reach),
    locateSide = makeLocator(side, reach)
  type Surface = Omit<GroundSample, 'normal'> & { edge: number }
  const roadSurface = (road: Road, m: Distance, x: number, z: number, id: string): Surface => {
    const p = road.at(m.s)
    const end = m.s === 0 || m.s === road.length
    const d = Math.abs(m.t)
    let t = m.t
    // Invert the banked XZ projection once. The vertical component of U
    // contributes to the horizontal offset on a slope.
    const up = profile(t, road.laneM, crown)
    t = (t + up * Math.sin(p.bank)) / Math.cos(p.bank)
    const width = road.laneM + road.shoulderM
    const offset = clamp(t, -width, width)
    const point = sectionPoint(p, offset, profile(offset, road.laneM, crown))
    let height = point.y + ((x - point.x) * p.fx + (z - point.z) * p.fz) * p.grade
    let edge = d - width,
      surface: GroundSample['surface'] = d <= road.laneM ? 'asphalt' : 'gravel'
    if (id === 'main' && (m.s < 23 || m.s > road.length - 23)) {
      const centre = road.at(m.s < 23 ? 0 : road.length)
      const dist = Math.hypot(x - centre.x, z - centre.z)
      edge = end ? dist - 18 : Math.min(edge, dist - 18)
      if (dist <= 18) surface = 'asphalt'
    }
    if (id === 'access') {
      const join = clamp(m.s / 8, 0, 1)
      height = mix(main.point(junctionS - m.t, main.laneM).y, height, join)
      height = mix(pad.y, height, smooth(0, 8, road.length - m.s))
      if (end) edge = Math.max(edge, Math.abs((x - p.x) * p.fx + (z - p.z) * p.fz))
    }
    return { height, s: m.s, t, surface, key: [id, p.edge, surface], edge }
  }
  const resolve = (x: number, z: number): Surface => {
    const a = locateMain(x, z),
      b = locateSide(x, z)
    const primary = a ? roadSurface(main, a, x, z, 'main') : undefined
    let chosen = primary
    if (b && !(primary && primary.surface === 'asphalt' && primary.edge <= 0)) {
      const access = roadSurface(side, b, x, z, 'access')
      if (!primary || access.edge <= primary.edge || access.edge <= 0) chosen = access
    }
    const yard = padDistance(pad, x, z)
    if (!chosen || yard < chosen.edge)
      chosen = { height: pad.y, s: 0, t: 0, edge: yard, surface: 'yard', key: ['yard'] }
    if (chosen.edge <= 0) return chosen
    const h = original(x, z),
      run = h > chosen.height ? grade.cutRun : grade.fillRun
    const height = chosen.height + clamp(h - chosen.height, -chosen.edge / run, chosen.edge / run)
    if (
      chosen.edge > grade.tieLimitM &&
      Math.abs(h - height) > 0.01 &&
      chosen.edge < grade.tieLimitM + 1
    )
      fail('alignment', 'earthworks exceed tie limit', chosen.key[0])
    return {
      ...chosen,
      height: chosen.edge >= grade.tieLimitM ? h : height,
      surface: 'soil',
      key: ['soil'],
    }
  }
  function height(x: number, z: number) {
    return resolve(x, z).height
  }
  function ground(x: number, z: number): GroundSample {
    if (!Number.isFinite(x + z)) fail('contact', 'non-finite', 'ground')
    const p = resolve(x, z)
    const dx = height(x - 0.01, z) - height(x + 0.01, z),
      dz = height(x, z - 0.01) - height(x, z + 0.01),
      n = Math.hypot(dx, 0.02, dz)
    return {
      s: p.s,
      t: p.t,
      surface: p.surface,
      height: p.height,
      key: p.key,
      normal: [dx / n, 0.02 / n, dz / n],
    }
  }
  const visible = (x: number, z: number) => {
    const p = resolve(x, z)
    return p.height - 0.27 * (1 - smooth(0, 5, p.edge))
  }
  const input = land.raster,
    span = (input.columns - 1) * input.spacing
  const grid = gridOf({
    size: [span, span],
    spacing: 4,
    center: [input.origin[0] + span / 2, input.origin[1] + span / 2],
  })
  const base = resampleRaster(input, grid, 'linear')
  const data = base.data.slice()
  const [ox, oz] = grid.origin
  const update = (x: number, z: number) => {
    const i = Math.round((x - ox) / 4),
      j = Math.round((z - oz) / 4)
    if (i >= 0 && j >= 0 && i < grid.columns && j < grid.rows) data[i + j * grid.columns] = visible(x, z)
  }
  const bounds = (road: Road) => {
    const { sections } = road
    return {
      minX: Math.min(...sections.map((p) => p.x)) - reach,
      maxX: Math.max(...sections.map((p) => p.x)) + reach,
      minZ: Math.min(...sections.map((p) => p.z)) - reach,
      maxZ: Math.max(...sections.map((p) => p.z)) + reach,
    }
  }
  const mb = bounds(main),
    sb = bounds(side)
  const area = {
    minX: Math.floor(Math.min(mb.minX, sb.minX, pad.minXZ[0] - reach) / 4) * 4,
    minZ: Math.floor(Math.min(mb.minZ, sb.minZ, pad.minXZ[1] - reach) / 4) * 4,
    maxX: Math.max(mb.maxX, sb.maxX, pad.maxXZ[0] + reach),
    maxZ: Math.max(mb.maxZ, sb.maxZ, pad.maxXZ[1] + reach),
  }
  for (let x = area.minX; x < area.maxX; x += 4)
    for (let z = area.minZ; z < area.maxZ; z += 4) update(x, z)
  const raster: Raster = createRaster(grid, data)
  return {
    main,
    side,
    junctionS,
    pad,
    ground,
    height,
    original,
    raster,
    visible,
    locateMain,
    locateSide,
    area,
  }
}
export type Graded = ReturnType<typeof gradeLand>
