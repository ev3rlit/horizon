import * as representation from '@everlight/rendering/representation'
import { grid, type Basin, type Patch } from './basin'
import { thinning } from './packing'
import type { Pose } from './route'

type Vector = readonly [number, number, number]
type Sample = representation.points.Sample
export type Plot = { patch: Patch; x: number; s: number }
const width = grid.pitch * 8

/** Invert the lens in the same right/up/forward frame used by the camera. */
export function ray(camera: Pose, u: number, v: number) {
  const { x, y, s, pitch, yaw, fov } = camera
  const scale = Math.tan(fov / 2)
  const right = ((2 * u - 1) * scale * 16) / 9,
    up = (1 - 2 * v) * scale
  const z = Math.cos(pitch) - Math.sin(pitch) * up
  const length = Math.hypot(1, right, up)
  const direction: Vector = [
    (Math.sin(yaw) * z + right * Math.cos(yaw)) / length,
    (Math.sin(pitch) + up * Math.cos(pitch)) / length,
    (Math.cos(yaw) * z - right * Math.sin(yaw)) / length,
  ]
  return { origin: [x, y, s] as Vector, direction }
}
function crowns(patch: Patch, density: number) {
  const { x, y, s, trees } = patch
  const samples: Sample[] = []
  for (let t = 0; t < trees.length; t += 4) {
    const e = trees[t],
      n = trees[t + 2],
      h = trees[t + 3] % 32
    if (!thinning(Math.round(e * 16) + 65536, Math.round((n - grid.center) * 16) + 65536, density))
      continue
    const gold = Math.floor(trees[t + 3] / 32) % 32 >= 16
    samples.push({
      id: [patch.i, patch.j, t / 4].join('-'),
      center: [e - x, trees[t + 1] + h * (gold ? 0.65 : 0.54) - y, n - s],
      radius: h * (gold ? 0.323 : 0.21),
      color: gold ? [0.69, 0.332, 0.027] : [0.086, 0.169, 0.067],
    })
  }
  return representation.points.block({ origin: [x, y, s], stepM: 1 / 16, samples })
}

/** Pick a crown by its measured support, never a made-up precise leaf hit.
 * An independent terrain march bounds the search behind the first ridge. */
export function pick(land: Basin, eye: Pose, u: number, v: number, density: number): Plot | undefined {
  const r = ray(eye, u, v)
  const [dx, dy, ds] = r.direction
  let depth = 0,
    px = eye.x,
    pz = eye.s
  while (depth < 8500) {
    px = eye.x + dx * depth
    pz = eye.s + ds * depth
    const above = eye.y + dy * depth - Math.max(0, land.height(px, pz))
    if (above <= 0.12) break
    depth += Math.max(0.25, Math.min(8, above * 0.29))
  }
  let selected: Patch | undefined
  for (const p of land.patches) {
    if (!p.trees.length) continue
    const x = p.x - eye.x,
      y = p.y - eye.y,
      s = p.s - eye.s
    const t = dx * x + dy * y + ds * s
    if (t < -p.radius || t > depth + p.radius || x * x + y * y + s * s - t * t > p.radius * p.radius)
      continue
    const points = crowns(p, density)
    const hit = representation.points.select(points, r)
    if (hit && hit.distance < depth) {
      depth = hit.distance
      const point = representation.points.world(points, hit.sample)
      px = point[0]
      pz = point[2]
      selected = p
    }
  }
  if (!selected && depth >= 8500) return
  const patch =
    selected ??
    land.patches.find((p) => Math.abs(p.x - px) < 2 * width && Math.abs(p.s - pz) < 2 * width)
  if (!patch) return
  const cell = (x: number, c: number) => c + (Math.floor((x - c) / width) + 0.5) * width
  return { patch, x: cell(px, patch.x), s: cell(pz, patch.s) }
}

/** An independent local question about light. At a 3.625 m spacing the
 * ellipsoid model is deliberately a proxy, not an optical measurement. */
export function inspectPlot(plot: Plot, density: number) {
  const side = 16,
    step = width / side,
    loX = plot.x - width / 2,
    loS = plot.s - width / 2
  const b = crowns(plot.patch, density)
  const here = b.samples
    .map((s) => ({ p: representation.points.world(b, s), r: s.radius }))
    .filter(({ p }) => p[0] >= loX && p[0] < loX + width && p[2] >= loS && p[2] < loS + width)
  let floor = plot.patch.y - 12,
    top = plot.patch.y + 12
  for (const { p, r } of here) {
    floor = Math.min(floor, p[1] - 1.75 * r)
    top = Math.max(top, p[1] + 1.75 * r)
  }
  const rows = Math.ceil((top - floor) / step)
  const extinction = new Float32Array(side * side * rows)
  for (const { p, r } of here) {
    const x = (p[0] - loX) / step - 0.5,
      z = (p[2] - loS) / step - 0.5,
      y = (p[1] - floor) / step - 0.5
    const range = r / step
    for (let j = Math.max(0, Math.ceil(z - range)); j <= Math.min(side - 1, z + range); j++)
      for (let i = Math.max(0, Math.ceil(x - range)); i <= Math.min(side - 1, x + range); i++)
        for (
          let k = Math.max(0, Math.ceil(y - range * 1.75));
          k <= Math.min(rows - 1, y + range * 1.75);
          k++
        ) {
          if ((i - x) ** 2 + ((k - y) / 1.75) ** 2 + (j - z) ** 2 <= range * range)
            extinction[i + side * (k + rows * j)] += 0.239
        }
  }
  const block = representation.voxel.block({
    origin: [loX, floor, loS],
    size: [side, rows, side],
    cellM: step,
    density: extinction,
  })
  const samples = Array.from({ length: side * side }, (_, i) => {
    const origin: Vector = [
      loX + ((i % side) + 0.5) * step,
      top + step,
      loS + (Math.floor(i / side) + 0.5) * step,
    ]
    const { transmission } = representation.voxel.integrate(block, { origin, direction: [0, -1, 0] })
    if (transmission === null) throw Error('Incomplete sky column')
    return { weight: step ** 2, coverage: 1 - transmission }
  })
  const tile = representation.statistics.estimate(
    { id: 'crownSurvey', basis: 'local', direction: [0, -1, 0], measure: 'projected', band: 'sky' },
    samples,
  )
  return {
    trees: here.length,
    width,
    transmission: 1 - tile.area.covered / tile.area.mass,
    x: Math.round(plot.x),
    s: Math.round(plot.s),
  }
}
