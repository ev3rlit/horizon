// Check continuous vertical clearance along the straight horizontal bearing
// of examples/studio/scripts/crossing.mjs, in addition to the ordinary 24 Hz authoring test.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Vector3 } from 'three'
import {
  cameraAt,
  fps,
  frameIndex,
  geometryKeys,
  originAxis,
  parseWorld,
  surfaceAt,
  surveyCamera,
  terrainProbe,
} from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { scoutWorld } from '../scripts/viewpoints.mjs'
import { section } from './section-geometry.mjs'
import { hash } from '../scripts/sections/views.mjs'

function cubic(keys, i, coordinate) {
  const a = keys[Math.max(0, i - 1)],
    b = keys[i],
    c = keys[i + 1],
    d = keys[Math.min(i + 2, keys.length - 1)]
  const dt = c.at - b.at
  const lo = coordinate(b.eye),
    hi = coordinate(c.eye)
  const m = (dt * (hi - coordinate(a.eye))) / (c.at - a.at)
  const n = (dt * (coordinate(d.eye) - lo)) / (d.at - b.at)
  return [lo, m, 3 * (hi - lo) - 2 * m - n, 2 * (lo - hi) + m + n]
}
function value([a, b, c, d], u) {
  return ((d * u + c) * u + b) * u + a
}
function difference(a, b) {
  return Math.hypot(...a.map((v, k) => v - b[k]))
}
function minimum(curve, lo, hi) {
  const [, b, c, d] = curve
  const roots = [lo, hi]
  if (Math.abs(d) < 1e-12) {
    if (c !== 0) roots.push(-b / (2 * c))
  } else {
    const square = c * c - 3 * b * d
    if (square >= 0) {
      // Avoid subtracting two nearly equal values for the small root.
      const q = -c - (c >= 0 ? 1 : -1) * Math.sqrt(square)
      if (q === 0) roots.push(0)
      else roots.push(q / (3 * d), b / q)
    }
  }
  return roots
    .filter((u) => u >= lo && u <= hi)
    .map((u) => ({ u, meters: value(curve, u) }))
    .sort((a, b) => a.meters - b.meters)[0]
}
function inverse(curve, d) {
  if (d <= curve[0]) return 0
  if (d >= value(curve, 1)) return 1
  let lo = 0,
    hi = 1
  for (let i = 0; i < 54; i++) {
    const u = (lo + hi) / 2
    if (value(curve, u) < d) lo = u
    else hi = u
  }
  return (hi + lo) / 2
}
// Synthetic minima at an endpoint, a double root and the interior of a very narrow peak.
assert.equal(minimum([1, 0, 0, -1], 0, 1).meters, 0)
assert.equal(minimum([0, 0, 0, 1], 0, 1).meters, 0)
assert.equal(minimum([1, -3, 3, 0], 0, 1).meters, 0.25)
assert.equal(minimum([1, 0, -3, 2], 0.9, 1).meters, 0)
assert.ok(Math.abs(inverse([0, 0, 3, -2], 0.5) - 0.5) < 1e-12)
assert.ok(minimum([0.249999, -1, 1, 0], 0.499, 0.501).meters < 0)

const input = process.argv[2] ?? 'docs/references/worlds/crossing.json'
const source = await readFile(input, 'utf8')
const world = parseWorld(source)
const out = process.env.OUT ?? 'artifacts/crossing'
const original = await readFile('examples/studio/worlds/03-krossa.json', 'utf8')
const { json } = await scoutWorld(original, {
  sites: '256',
  count: '6',
  frame: '0',
  height: '28',
  ceiling: '820',
  detail: true,
})
const parent = parseWorld(json)
const originalTrack = process.argv[3] ? await readFile(process.argv[3], 'utf8') : source
const originalWorld = parseWorld(originalTrack)
const wide = structuredClone(parent)
wide.terrain.elevation.surround = true
wide.environment.cloudBase = 1320
// Runtime and Studio both parse after editing. Match the schema key
// order before comparing the serialised cache keys.
assert.deepEqual(geometryKeys(parseWorld(JSON.stringify(wide))), geometryKeys(originalWorld))
assert.deepEqual(
  { ...wide, name: world.name, bookmarks: world.bookmarks, camera: world.camera },
  originalWorld,
)
const expected = structuredClone(originalWorld)
for (const name of ['focus', 'detailSites'])
  expected.terrain.elevation[name] = world.terrain.elevation[name]
if (world.terrain.elevation.detailLine)
  expected.terrain.elevation.detailLine = world.terrain.elevation.detailLine
assert.deepEqual(expected, world)
const { terrain } = await compileExample(world)
const keys = world.camera
const vantage = parent.bookmarks.find((m) => m.id === 'vista-6')
const { eye, target, fov } = vantage
assert.deepEqual(keys[0], { at: 0, eye, target, fov })
const base = new Vector3(...eye)
const bearing = new Vector3(...target).sub(base).setY(0).normalize()
const range = ([x, , z]) => (x - base.x) * bearing.x + (z - base.z) * bearing.z
const cross = ([x, , z]) => (x - base.x) * bearing.z - (z - base.z) * bearing.x
const slices = section(terrain, base, bearing)
const level = world.water.level
const ground = (p) => Math.max(level, surfaceAt(terrain, p[0], p[2]))
const final = keys.at(-1)
const distance = range(final.eye)
const atEnd = surfaceAt(terrain, final.eye[0], final.eye[2])
assert.ok(Math.abs(distance - 21123.36962) < 1e-4)
if (!process.argv[3])
  assert.ok(Math.abs(atEnd - 1193.08507) < 1e-4 && Math.abs(final.eye[1] - atEnd - 180) < 1e-4)
assert.ok(keys.every((k) => Math.abs(cross(k.eye)) < 1e-8))
const summary = {
  minSpeed: Infinity,
  maxSpeed: 0,
  segments: 0,
  minimum: { meters: Infinity },
  minima: [],
}
for (let i = 0; i < keys.length - 1; i++) {
  const s = cubic(keys, i, range),
    y = cubic(keys, i, (p) => p[1])
  const start = keys[i].at,
    dt = keys[i + 1].at - start
  const speed = [s[1], 2 * s[2], 3 * s[3], 0].map((x) => x / dt)
  const minSpeed = minimum(speed, 0, 1).meters
  const maxSpeed = -minimum(
    speed.map((x) => -x),
    0,
    1,
  ).meters
  assert.ok(minSpeed > 0, 'non-monotone interval ' + start)
  summary.minSpeed = Math.min(summary.minSpeed, minSpeed)
  summary.maxSpeed = Math.max(summary.maxSpeed, maxSpeed)
  const a = range(keys[i].eye),
    b = range(keys[i + 1].eye)
  for (let j = 0; j <= 8; j++) {
    const u = j / 8,
      pose = cameraAt(keys, start + dt * u)
    assert.ok(
      Math.abs(value(s, u) - range(pose.eye)) < 1e-8 && Math.abs(value(y, u) - pose.eye[1]) < 1e-8,
    )
  }
  const aboveWater = minimum([y[0] - level, ...y.slice(1)], 0, 1)
  let local = { surface: 'water', ...aboveWater }
  let done = a
  for (const part of slices) {
    const lo = Math.max(a, part.left),
      hi = Math.min(b, part.right)
    if (lo >= hi) continue
    assert.ok(Math.abs(lo - done) < 1e-6, 'section gap at ' + done)
    done = hi
    const slope = (part.at(part.right) - part.at(part.left)) / (part.right - part.left)
    const clearance = y.map((v, j) => (j === 0 ? v - part.at(s[0]) : v - slope * s[j]))
    const left = inverse(s, lo),
      right = inverse(s, hi)
    assert.ok(Math.abs(value(s, left) - lo) < 1e-6 && Math.abs(value(s, right) - hi) < 1e-6)
    const check = minimum(clearance, left, right)
    if (local.meters > check.meters) local = { surface: 'terrain', ...check }
    summary.segments++
  }
  assert.ok(Math.abs(b - done) < 1e-6)
  const t = start + dt * local.u
  const pose = cameraAt(keys, t)
  const item = {
    start,
    seconds: t,
    distance: range(pose.eye),
    surface: local.surface,
    meters: local.meters,
  }
  assert.ok(Math.abs(pose.eye[1] - ground(pose.eye) - item.meters) < 1e-5, JSON.stringify(item))
  summary.minima.push(item)
  if (summary.minimum.meters > item.meters) summary.minimum = item
}
assert.ok(summary.minimum.meters >= 27.99)
const sample = surveyCamera(world, terrain)
assert.ok(!sample.outside && !sample.noDirection && !sample.submerged)
const last = frameIndex(final.at)
const origins = []
let prev,
  length = 0,
  maxSlew = 0
const at = (frame) => cameraAt(keys, frame / fps)
const direction = (p) => new Vector3(...p.target).sub(new Vector3(...p.eye)).normalize()
const references = JSON.parse(await readFile('docs/references/terrain.json', 'utf8')).photos
const stops = world.bookmarks.map(({ frame, reference, id, eye, target, fov }) => {
  assert.deepEqual(at(frame), { eye, target, fov })
  assert.ok(references.some((p) => p.serial === reference))
  return {
    id,
    frame,
    reference,
    distance: range(eye),
    clearance: eye[1] - ground(eye),
    span: terrainProbe(terrain, eye[0], eye[2]).span,
  }
})
for (let frame = 0; frame <= last; frame++) {
  const pose = at(frame)
  assert.ok(Math.abs(cross(pose.eye)) < 1e-8)
  const cell = pose.eye.map(originAxis)
  if (!origins.length || difference(cell, origins.at(-1).cell) > 0)
    origins.push({ frame, cell, eye: pose.eye })
  if (prev) {
    length += difference(pose.eye, prev.eye)
    maxSlew = Math.max(maxSlew, ((direction(pose).angleTo(direction(prev)) * 180) / Math.PI) * fps)
  }
  prev = pose
}
assert.equal(origins.length, 5)
assert.ok(maxSlew < 10)
const report = {
  world: hash(source),
  parent: hash(json),
  originalTrack: hash(originalTrack),
  finalGround: atEnd,
  triangles: terrain.indices.length / 3,
  surroundTriangles: (terrain.surround.indices.length - terrain.indices.length) / 3,
  first: keys[0],
  last: final,
  horizontal: distance,
  polyline: length,
  maxSlew,
  stops,
  origins,
  sample,
  continuous: summary,
}
await mkdir(out, { recursive: true })
await writeFile(join(out, 'trajectory.json'), JSON.stringify(report, null, 2) + '\n')
console.log(
  'Distance',
  distance,
  length,
  'm. Eye above first and final ground',
  summary.minimum,
  final.eye[1] - atEnd,
)
console.log(
  'Horizontal speed',
  summary.minSpeed,
  summary.maxSpeed,
  'm/s. Max angular speed',
  maxSlew,
  'deg/s',
)
console.table(stops)
console.log(
  'Origins',
  origins.map((v) => v.frame),
  'slices / key spans',
  summary.segments,
)
