import {
  createRaster,
  gridOf,
  sampleRaster,
  resampleRaster,
  fields,
  rasterizeField,
  streamErosion,
  slideErosion,
  waterErosion,
  drain,
  drainageArea,
  type Raster,
} from '@everlight/rendering/features'
import { projectDigest } from 'everlight-engine/authoring'
import { fail, smooth, mix } from './roads.js'

type Relief = {
  centerXZ: [number, number]
  spanM: number
  mesaXZ: [number, number]
  farRidgeXZ: [number, number]
  ridgeM: number
  layersM: number[]
  outletXZ: [number, number]
}
type Erosion = { cells: number[]; steps: number[] }
export const channel = (seed: number, name: string) =>
  Number.parseInt(projectDigest(JSON.stringify([seed, name])).slice(7, 15), 16)
const bell = (x: number) => Math.exp(-x * x)

// The basin floor tilts towards its outlet. Two shelves and alluvial fans connect
// the caprock to the valley. No alignment, camera or loaded tiles enter this function.
export function basin(args: Relief, erosion: Erosion, seed: number, preview: boolean) {
  const { centerXZ, spanM, mesaXZ, farRidgeXZ, ridgeM, layersM, outletXZ } = args
  const grid = (n: number) => gridOf({ size: [spanM, spanM], spacing: spanM / n, center: centerXZ })
  const target = grid(erosion.cells.at(-1)!)
  const outlet = outletXZ.map((v, i) => (v - target.origin[i]) / target.spacing)
  if (
    !outlet.every(Number.isInteger) ||
    outlet.some((k) => k < 0 || k >= target.columns) ||
    !outlet.some((k) => k === 0 || k === target.columns - 1)
  )
    fail('drainage', 'outlet must lie on a boundary sample', 'outletXZ')
  const coarse = grid(erosion.cells[0])
  const noise = (size: number, octaves: number, id: string, g = coarse) =>
    rasterizeField(fields.fbm({ size, octaves, seed: channel(seed, id) % 1000000 }), g)
  const hills = noise(960, 5, 'fault'),
    rock = noise(360, 5, 'resistance')
  const data = new Float32Array(coarse.columns * coarse.rows)
  const low = layersM[0],
    cap = layersM.at(-1)!,
    shelf = layersM[Math.floor(layersM.length / 2)]
  for (let k = 0; k < data.length; k++) {
    const x = coarse.origin[0] + (k % coarse.columns) * coarse.spacing,
      z = coarse.origin[1] + Math.floor(k / coarse.columns) * coarse.spacing
    const u = x - centerXZ[0],
      v = z - centerXZ[1],
      n = hills.data[k],
      m = rock.data[k]
    const rim = smooth(
      0,
      1700,
      Math.hypot((x - farRidgeXZ[0]) * 0.38, z - farRidgeXZ[1]) - 620 + n * 550,
    )
    const valley = 1 - smooth(240, 670, Math.abs(u))
    const floor =
      16 +
      0.031 * v +
      18 +
      9 * bell((v - 880) / 240) -
      16 * smooth(1020, 1450, v) +
      0.115 * (outletXZ[0] - x) * bell((v - spanM * 0.03) / 210) * bell((u - 80) / 250)
    const west = Math.hypot((x - mesaXZ[0]) * 0.91, (z - mesaXZ[1]) * 0.38) - 130 * n - 57 * m
    const east = Math.hypot((x + mesaXZ[0] - centerXZ[0] * 2) * 0.76, (v + 1000) * 0.45) + 120 * m
    const d = Math.min(west, east) - m * 72
    const mesa =
      mix(low, shelf, 1 - smooth(400, 570, d)) + (cap - shelf) * (1 - smooth(310, 400, d)) + m * 16
    const ramp = 1 - smooth(445, 815, d)
    const ridge = (1 - rim) * ridgeM * (0.82 + 0.75 * n + 0.27 * m)
    const relief =
      mix(floor, mesa, ramp) +
      ridge +
      (1 - valley) * (60 * n + 22 * m + smooth(1050, 2550, Math.abs(u)) * 340) +
      valley * (n * 7 + 4 * m)
    data[k] = relief
  }
  let heights = createRaster(coarse, data)
  const stages = preview ? Math.min(2, erosion.cells.length) : erosion.cells.length
  for (let i = 0; i < stages; i++) {
    const count = erosion.cells[i],
      g = grid(count)
    const level = i === 0 ? heights : resampleRaster(heights, g)
    const fine = noise(7 * g.spacing, 3, 'grain-' + count, g)
    const a = new Float32Array(level.data.length),
      resistance = new Float32Array(a.length)
    for (let k = 0; k < a.length; k++) {
      const h = level.data[k]
      const cliffs = smooth(low - 25, cap, h)
      const stone = layersM.reduce((n, y) => Math.max(n, bell((h - y) / 12)), 0)
      a[k] = h + fine.data[k] * Math.sqrt(g.spacing) * (0.38 + 6 * cliffs)
      resistance[k] = 0.00009 * (1 - 0.85 * stone) * (1 + 0.3 * fine.data[k])
    }
    heights = streamErosion(createRaster(g, a), {
      uplift: 0.00001,
      erodibility: createRaster(g, resistance),
      angle: 1.2,
      years: 60 * g.spacing,
      concavity: 0.29,
      diffusion: 0.0003,
      steps: preview ? 1 : erosion.steps[i],
    })
  }
  const weathered = waterErosion(slideErosion(heights, { angle: 1.13, steps: preview ? 1 : 12 }), {
    rain: 0.002,
    evaporation: 0.03,
    capacity: 0.6,
    dissolving: 0.5,
    settling: 0.8,
    seconds: 0.08,
    steps: preview ? 1 : 24,
  })
  const raw =
    heights.columns === target.columns ? weathered.heights : resampleRaster(weathered.heights, target)
  // An incision through the valley leads the dry wash to the declared outfall.
  const channelFloor = raw.data.slice()
  const north = outletXZ[1] === target.origin[1]
  const headZ =
    centerXZ[1] + (north ? 1 : -1) * Math.round((0.071 * spanM) / target.spacing) * target.spacing
  const channelX = outletXZ[0]
  const headX = centerXZ[0] - Math.round((0.045 * spanM) / target.spacing) * target.spacing
  // Downstream the wash turns around a spur before it leaves the basin.
  // Sculpt a broad pass through the mountain mass, keeping the thalweg
  // monotone even where the surveyed centre is between two grid samples.
  const sign = north ? 1 : -1
  const length = Math.abs(headZ - outletXZ[1])
  for (let j = 0; j < target.rows; j++) {
    const z = target.origin[1] + j * target.spacing
    const distance = Math.max(0, (headZ - z) * sign)
    const t = Math.max(0, (distance / length - 0.3) / 0.7)
    const shift =
      Math.round((spanM * 0.095 * Math.sin(t * Math.PI) ** 2) / target.spacing) * target.spacing
    const bend = channelX + shift
    const radius = 43 + spanM * 0.143 * smooth(0, 0.5, t)
    for (let i = 0; i < target.columns; i++) {
      const k = i + j * target.columns
      const x = target.origin[0] + i * target.spacing
      const dist = Math.min(
        Math.hypot(Math.max(0, x - channelX, headX - x), z - headZ),
        Math.hypot(x - bend, Math.max(0, (z - headZ) * sign)),
      )
      if (dist < radius) {
        const bed = 55 - 0.013 * (x - shift - centerXZ[0]) - 0.034 * distance + 0.3 * dist
        channelFloor[k] = mix(bed, channelFloor[k], smooth(2, radius, dist))
      }
    }
  }
  const raster = createRaster(target, channelFloor),
    flow = drain(raster)
  const area = drainageArea(raster, flow)
  const original = (x: number, z: number) => sampleRaster(raster, x, z)
  const outletIndex = outlet[1] * target.columns + outlet[0]
  const upstream =
    ((headZ - target.origin[1]) / target.spacing) * target.columns +
    (headX - target.origin[0]) / target.spacing
  return {
    raster,
    strata: { seed, layersM, mesaXZ, centerXZ },
    area,
    flow,
    original,
    outletIndex,
    upstream,
    deposit: weathered.deposit,
    water: weathered.water,
  }
}
export type Basin = ReturnType<typeof basin>
export function traceOutlet(land: Basin, bed: Raster) {
  const flow = bed === land.raster ? land.flow : drain(bed)
  let at = land.upstream
  for (let i = 0; i < flow.receiver.length; i++) {
    if (at === flow.receiver[at]) return at
    at = flow.receiver[at]
  }
  return fail('drainage', 'cycle', 'wash')
}
