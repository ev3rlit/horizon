import { cpus } from 'node:os'
import { bvh } from '../../../src/reference/bvh'
import { pinhole } from '../../../src/reference/camera'
import { offset, type Intersector } from '../../../src/reference/intersect'
import { add, at, dot, scale, sub, unit, type Ray } from '../../../src/reference/math'
import { stationIndex } from '../../../examples/studio/polar-relay/reference/index'
import {
  expand,
  instanceData,
  transform,
  type Station,
} from '../../../examples/studio/polar-relay/reference/instances'
import {
  capture,
  faceLabels,
  type Primary,
} from '../../../examples/studio/polar-relay/reference/primary'
import { frame } from '../../../examples/studio/polar-relay/reference/station'

export function footprint(station: Station) {
  const { scene, library, placements } = station
  const models = Object.values(library)
  // Give the expanded baseline indexed vertices too. Count compact UTF-8
  // scene data in both cases, without compression or any preview images.
  const vertices = scene.data.vertices.slice(),
    triangles = scene.data.triangles.slice()
  for (const item of placements) {
    const data = library[item.model].data
    const start = vertices.length
    for (const v of data.vertices) vertices.push(transform(item, v))
    for (const {
      indices: [a, b, c],
      material,
    } of data.triangles) {
      triangles.push({
        indices: [a + start, b + start, c + start],
        material: item.material < 0 ? material : item.material,
      })
    }
  }
  const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data))
  const flatBytes = bytes({ ...scene.data, vertices, triangles })
  const sharedBytes = bytes({ ...scene.data, ...instanceData(station) })
  const stored = scene.faces.length + models.reduce((sum, m) => sum + m.faces.length, 0)
  return {
    uniqueMeshes: 1 + models.length,
    placements: placements.length,
    instancesByModel: Object.fromEntries(
      Object.keys(library).map((key) => [key, placements.filter((p) => p.model === key).length]),
    ),
    lights: scene.lights.length,
    storedTriangles: stored,
    expandedTriangles: station.triangles,
    triangleSaving: 1 - stored / station.triangles,
    flatBytes,
    sharedBytes,
    byteSaving: 1 - sharedBytes / flatBytes,
  }
}

export function equivalent(a: Primary, b: Primary) {
  if (a.width !== b.width || a.height !== b.height || a.u !== b.u || a.v !== b.v)
    throw new Error('Different camera samples')
  let visibility = 0,
    material = 0,
    normal = 0,
    group = 0,
    distance = 0,
    maxDepthError = 0
  const examples: { x: number; y: number; shared: number; expanded: number }[] = []
  for (let i = 0; i < a.depth.length; i++) {
    const previous = visibility + material + normal + group + distance
    if (Boolean(a.depth[i]) !== Boolean(b.depth[i])) visibility++
    if (a.material[i] !== b.material[i]) material++
    if (a.names[a.groups[i]] !== b.names[b.groups[i]]) group++
    const delta = Math.abs(a.depth[i] - b.depth[i])
    if (!(delta <= 1e-8 * Math.max(1, b.depth[i]))) distance++
    maxDepthError = Math.max(maxDepthError, delta)
    for (let c = 0; c < 3; c++) {
      const k = i * 3 + c
      if (!(Math.abs(a.normal[k] - b.normal[k]) <= 1e-6)) {
        normal++
        break
      }
    }
    if (examples.length < 5 && previous !== visibility + material + normal + group + distance)
      examples.push({
        x: i % a.width,
        y: Math.floor(i / a.width),
        shared: a.material[i],
        expanded: b.material[i],
      })
  }
  return {
    pixels: a.depth.length,
    visibility,
    material,
    normal,
    group,
    distance,
    maxDepthError,
    examples,
    pass: visibility + material + normal + group + distance === 0,
  }
}

// Also test the back of the modules, grazing geometry, off-axis rays and
// bounded, unnormalised shadow segments. Triangle IDs on coincident seams
// may differ; the first visible group, material, plane and distance must agree.
export function checkRays(s: Station, compact: Intersector, flat: Intersector, count: number) {
  const cam = pinhole(s.scene.data.camera, frame.width, frame.height)
  const { labels } = faceLabels(s)
  let state = 91
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  let mismatches = 0,
    shadows = 0,
    shadowMismatches = 0
  for (let i = 0; i < count * 2; i++) {
    const ray: Ray =
      i < count
        ? cam(random() * frame.width, random() * frame.height)
        : {
            origin: [random() * 75 - 19, random() * 30 - 10, -random() * 62],
            direction: unit([random() - 0.5, random() - 0.5, random() - 0.5]),
          }
    const hit = compact.closest(ray),
      ref = flat.closest(ray)
    if (!hit || !ref) {
      if (hit !== ref) mismatches++
      continue
    }
    if (
      labels[hit.face.id] !== labels[ref.face.id] ||
      hit.face.material !== ref.face.material ||
      Math.abs(dot(hit.face.normal, ref.face.normal)) < 0.999999 ||
      Math.abs(hit.t - ref.t) > 1e-8 * Math.max(1, ref.t)
    )
      mismatches++
    const n = hit.face.normal
    const facing = dot(n, ray.direction) > 0 ? scale(n, -1) : n
    const origin = offset(at(ray, hit.t), facing)
    const l = s.scene.lights[Math.floor(random() * s.scene.lights.length)]
    const target = offset(add(add(l.corner, scale(l.u, random())), scale(l.v, random())), l.normal)
    const direction = sub(target, origin)
    if (dot(direction, facing) <= 0 || dot(direction, l.normal) >= 0) continue
    shadows++
    if (compact.occluded({ origin, direction }, 1) !== flat.occluded({ origin, direction }, 1))
      shadowMismatches++
  }
  return {
    rays: count * 2,
    mismatches,
    shadows,
    shadowMismatches,
    pass: mismatches === 0 && shadows > 0 && shadowMismatches === 0,
  }
}

export function benchmark(s: Station) {
  function timed<T>(fn: () => T) {
    const t = performance.now(),
      value = fn()
    return { value, ms: performance.now() - t }
  }
  const shared = timed(() => stationIndex(s)),
    flat = timed(() => bvh(expand(s)))
  const cam = pinhole(s.scene.data.camera, frame.width, frame.height)
  const rays = Array.from({ length: 50000 }, (_, i) =>
    cam((i * 17281) % frame.width, (i * 343) % frame.height),
  )
  function run(index: Intersector) {
    let hits = 0
    for (const ray of rays) if (index.closest(ray)) hits++
    return hits
  }
  // Alternate which index goes first. Record timing as an observation,
  // not as a machine-dependent pass/fail gate.
  run(shared.value)
  run(flat.value)
  const a: number[] = [],
    b: number[] = []
  for (let i = 0; i < 5; i++) {
    for (const index of i % 2 ? [shared, flat] : [flat, shared]) {
      const measurement = timed(() => run(index.value))
      ;(index === shared ? a : b).push(measurement.ms)
    }
  }
  const median = (series: number[]) => series.slice().sort((x, y) => x - y)[2]
  const compact = timed(() => capture(s, shared.value))
  const baseline = timed(() => capture(s, flat.value))
  const pixels = equivalent(compact.value, baseline.value)
  const raysTest = checkRays(s, shared.value, flat.value, 100000)
  const geometry = footprint(s)
  return {
    image: compact.value,
    index: shared.value,
    report: {
      geometry,
      pixels,
      rays: raysTest,
      pass: pixels.pass && raysTest.pass,
      timing: {
        cpu: cpus()[0]?.model,
        arch: process.arch,
        node: process.version,
        rays: rays.length,
        shared: { buildMs: shared.ms, frameMs: compact.ms, runsMs: a, medianMs: median(a) },
        flat: { buildMs: flat.ms, frameMs: baseline.ms, runsMs: b, medianMs: median(b) },
        medianSpeedup: median(b) / median(a),
      },
    },
  }
}
