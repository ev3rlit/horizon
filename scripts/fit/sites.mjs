// Allocation for a known camera track. The runtime's RTIN split test and
// total face budget are unchanged. All analysis takes place before playback.
import {
  cameraAt,
  clamp,
  decodeElevation,
  heightSampler,
  limits,
  lineFromTrack,
  maxDetailSites,
  parseWorld,
  serializeWorld,
  surfaceAt,
  surveyCamera,
  terrainMesh,
  terrainProbe,
} from 'astra-engine/core'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { camera, terrainRay } from '../motion/geometry.mjs'

const hash = (data) => createHash('sha256').update(data).digest('hex')
const width = 1920,
  height = 800,
  spacing = 0.125,
  cell = 128,
  candidates = 512,
  cap = 100,
  reach = 4000
const coordinate = (x) => Math.round(clamp(x, limits.focus.min, limits.focus.max))
const site = (pose) => [coordinate(pose.eye[0]), coordinate(pose.eye[2])]
const pick = (sorted, p) => sorted[Math.ceil(p * sorted.length) - 1]
function stats(errors) {
  if (!errors.length) return null
  errors.sort((a, b) => a - b)
  const mean = errors.reduce((sum, v) => sum + v, 0) / errors.length
  return {
    samples: errors.length,
    mean,
    p50: pick(errors, 0.5),
    p95: pick(errors, 0.95),
    p99: pick(errors, 0.99),
    max: errors.at(-1),
  }
}
export async function highland(world) {
  const field = world.terrain.elevation
  if (field?.sampling !== 'adaptive' || !/^[a-z0-9-]+$/.test(field.id))
    throw Error('적응형 표고 지형을 선택하세요.')
  const url = new URL('../../worlds/relief/' + field.id + '.r16.gz', import.meta.url)
  return decodeElevation(field.id, await readFile(url))
}
// The view and the horizontal test points are independent of the candidate.
// Only the height changes. Exclude submerged points in the sampling mesh and
// reference function. A candidate may put them under water, so clamp to sea.
export function samples(world, grid, base, times, columns = 48, rows = 20) {
  const trace = terrainRay(base)
  const sample = heightSampler(world, grid)
  const sea = world.water?.level ?? -Infinity
  const items = []
  for (const t of times) {
    const lens = camera(cameraAt(world.camera, t), width, height)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++) {
        const ray = lens.direction(((i + 0.5) * width) / columns, ((j + 0.5) * height) / rows)
        const p = trace(lens.eye, ray)
        if (!p || p.y < sea) continue
        const { x, z } = p
        const exact = sample(x, z, spacing)
        if (exact < sea) continue
        const ref = lens.project(p.setY(exact))
        if (!ref) continue
        items.push({
          x,
          z,
          t,
          exact,
          error(h) {
            const px = lens.project(p.setY(Math.max(sea, h)))
            return px ? Math.hypot(ref[0] - px[0], ref[1] - px[1]) : height
          },
        })
      }
  }
  return items
}
export function evaluateFit(points, ground, duration) {
  const intervals = Array.from({ length: 6 }, () => [])
  const errors = points.map((p) => {
    const err = p.error(surfaceAt(ground, p.x, p.z))
    intervals[Math.min(5, Math.floor((6 * p.t) / duration))].push(err)
    return err
  })
  return { all: stats(errors), bySixth: intervals.map(stats) }
}
// Accumulate the capped screen residual, weighted position and current
// horizontal triangle span for each occupied 128 m square.
function bins(points, ground) {
  const cells = new Map()
  for (const point of points) {
    const { x, z } = point
    const { span, bed } = terrainProbe(ground, x, z)
    const error = Math.min(cap, point.error(bed))
    const key = Math.floor(x / cell) + ',' + Math.floor(z / cell)
    const v = cells.get(key) ?? { x: 0, z: 0, span: 0, weight: 0 }
    v.x += x * error
    v.z += z * error
    v.span += span * error
    v.weight += error
    cells.set(key, v)
  }
  return [...cells.values()]
    .filter((c) => c.weight > 0.01)
    .map(({ x, z, span, weight }) => ({
      x: x / weight,
      z: z / weight,
      span: span / weight,
      weight,
      covered: 0,
    }))
    .sort((a, b) => b.weight - a.weight)
}
function choose(points, ground, count, cells, focus = false, exclude = []) {
  const binsUsed = bins(points, ground)
  const choices = binsUsed.slice(0, candidates).map((v) => [coordinate(v.x), coordinate(v.z)])
  const used = new Set(exclude.map((x) => x.join()))
  const factor = 576 / cells
  function marginal([x, z], apply = false) {
    let total = 0
    for (const p of binsUsed) {
      const dd = (p.x - x) ** 2 + (p.z - z) ** 2
      const pitch = 0.95 * factor + Math.min(0.74, 0.12 * factor) * Math.sqrt(dd)
      const benefit = 1 - (focus ? dd / (reach * reach) : (pitch / p.span) ** 2)
      if (benefit > p.covered) {
        total += p.weight * (benefit - p.covered)
        if (apply) p.covered = benefit
      }
    }
    return total
  }
  const result = []
  for (let i = 0; i < count; i++) {
    let best = 0,
      at
    for (const candidate of choices) {
      if (used.has(candidate.join())) continue
      const gain = marginal(candidate)
      if (gain > best) {
        best = gain
        at = candidate
      }
    }
    if (!at) break
    used.add(at.join())
    marginal(at, true)
    result.push(at)
  }
  return result
}
export function safePath(world, ground) {
  const check = surveyCamera(world, ground)
  const issues = []
  for (const {
    id,
    eye: [x, y, z],
  } of world.bookmarks ?? []) {
    if (
      Math.max(Math.abs(x), Math.abs(z)) > 16000 ||
      y <= Math.max(world.water?.level ?? -Infinity, surfaceAt(ground, x, z))
    )
      issues.push(id)
  }
  return {
    check,
    issues,
    valid: !check.submerged && !check.noDirection && !check.outside && !issues.length,
  }
}

export async function fit(source, { keepFocus = false, compareShift = false, line = false } = {}) {
  const world = parseWorld(source)
  const grid = await highland(world)
  const chord = line && lineFromTrack(world.camera)
  if (line && !chord)
    throw Error('시작과 끝이 서로 다르고 지도 경계에서 1.5 km 이상 떨어진 경로를 선택하세요.')
  const cells = world.render.terrainCells
  const build = (doc) => terrainMesh(doc, cells, grid)
  const base = build(world)
  const elevation = world.terrain.elevation
  const duration = world.camera.at(-1).at
  const schedule = Array.from({ length: 61 }, (_, i) => (duration * i) / 60)
  const train = samples(world, grid, base, schedule)
  if (!train.length) throw Error('화면에서 수면 위의 지형 표본을 찾지 못했습니다.')
  const first = site(world.camera[0])
  const evenlySpaced = Array.from({ length: maxDetailSites }, (_, i) =>
    site(cameraAt(world.camera, (duration * i) / (maxDetailSites - 1))),
  )
  const uniform = [...new Map(evenlySpaced.map((v) => [v.join(), v])).values()]
  const plans = []
  const candidate = (focus, detailSites, detailLine = elevation.detailLine) => {
    const doc = structuredClone(world)
    const e = doc.terrain.elevation
    if (focus) e.focus = focus
    e.detailSites = detailSites
    if (detailLine) e.detailLine = detailLine
    return doc
  }
  function record(label, doc, ground = build(doc)) {
    const { check, issues, valid } = safePath(doc, ground)
    const { detailSites, focus, detailLine } = doc.terrain.elevation
    const { all: score } = evaluateFit(train, ground, duration)
    const triangles = ground.indices.length / 3
    plans.push({
      label,
      score,
      triangles,
      focus,
      detailSites,
      detailLine,
      valid,
      eligible: valid && label !== 'shifted',
      check,
      issues,
    })
  }
  record('original', world, base)
  record('uniform', candidate(elevation.focus, uniform))
  function local(label, focus, pinned = [first]) {
    const current = build(candidate(focus, pinned))
    const sites = choose(train, current, maxDetailSites - pinned.length, cells, false, pinned)
    record(label, candidate(focus, [...pinned, ...sites]))
  }
  local('fixed', elevation.focus)
  if (!keepFocus) {
    const focus = choose(train, base, 1, cells, true)[0]
    if (focus) {
      // Moving the main focus alone can destroy contact in the old foreground.
      // Keep an explicit detail site there. The unprotected shift is measured
      // only by the regression, never selected for the artist's document.
      const old = elevation.focus ?? [0, 0]
      const pins = first.join() === old.join() ? [first] : [first, old]
      if (compareShift) local('shifted', focus)
      local('anchored', focus, pins)
    }
  }
  if (chord) {
    // Keep point allocations unchanged across the pair. Do not reward a
    // shift that abandons the artist's original foreground.
    for (const plan of plans.slice()) {
      if (!['original', 'fixed', 'anchored'].includes(plan.label)) continue
      record(plan.label + '-line', candidate(plan.focus, plan.detailSites, chord))
    }
  }
  const best = plans
    .filter((p) => p.eligible)
    .sort((a, b) => a.score.p95 - b.score.p95 || a.score.mean - b.score.mean)[0]
  if (!best) throw Error('안전한 카메라 경로를 찾지 못했습니다. 지형과 북마크의 높이를 확인하세요.')
  const output =
    best.label === 'original'
      ? source
      : serializeWorld(candidate(best.focus, best.detailSites, best.detailLine))
  const report = {
    source: hash(source),
    result: hash(output),
    width,
    height,
    spacing,
    cell,
    candidates,
    cap,
    reach,
    samples: { columns: 48, rows: 20, poses: schedule.length, kept: train.length },
    keepFocus,
    line,
    requested: 2 * cells * cells,
    chosen: best.label,
    plans,
  }
  return { output, report }
}
