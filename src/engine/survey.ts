import { surfaceAt, type Boulder } from './rocks.js'
import { cameraAt } from './time.js'
import { fps, frameIndex } from './shot.js'
import type { Ground } from './adaptive.js'
import { worldSchema, type World, type Pose, type Vec3 } from './world.js'

type Issue = { firstFrame: number; count: number }
type LowPoint = { frame: number; meters: number; surface: 'terrain' | 'water' }

// An authoring check for exactly the positions visited by the 24 Hz path.
// This deliberately doesn't attempt continuous sweeps or model collisions.
export function surveyCamera(world: World, terrain: Ground) {
  const { positions } = terrain
  const end = world.camera.at(-1)!.at
  const frames = frameIndex(end) + 1
  let minimum: LowPoint | null = null
  let outside: Issue | null = null
  let submerged: Issue | null = null
  let noDirection: Issue | null = null
  const record = (issue: Issue | null, i: number) => {
    const result = issue ?? { firstFrame: i, count: 0 }
    result.count++
    return result
  }
  for (let i = 0; i < frames; i++) {
    const {
      eye: [x, y, z],
      target,
    } = cameraAt(world.camera, Math.min(i / fps, end))
    if (Math.hypot(x - target[0], y - target[1], z - target[2]) < 0.01)
      noDirection = record(noDirection, i)
    if (
      terrain.branches
        ? Math.max(Math.abs(x), Math.abs(z)) > 16000
        : x < positions[0] ||
          x > positions[positions.length - 3] ||
          z < positions[2] ||
          z > positions[positions.length - 1]
    ) {
      outside = record(outside, i)
      continue
    }
    const ground = surfaceAt(terrain, x, z)
    const water = world.water?.level ?? -Infinity
    const meters = y - Math.max(ground, water)
    if (meters <= 0) submerged = record(submerged, i)
    if (!minimum || meters < minimum.meters)
      minimum = { frame: i, meters, surface: water > ground ? 'water' : 'terrain' }
  }
  return { frames, minimum, outside, submerged, noDirection }
}

// Authoring operation. Re-anchor eye and target together so the lens,
// orientation, timing and XZ framing survive a terrain change. A path
// may dip below the new bed *between* keys. A single extra lift retains
// its interpolated pitch, while bookmarks can be corrected individually.
export function fitSurveyViews(
  world: World,
  before: Ground,
  after: Ground,
  stones: readonly Boulder[] = [],
) {
  const result = structuredClone(world)
  const water = world.water?.level ?? -Infinity
  const inside = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) <= 16000
  const floor = (grid: Ground, x: number, z: number) => Math.max(water, surfaceAt(grid, x, z))
  const shift = (pose: Pose, dy: number) => {
    pose.eye[1] += dy
    pose.target[1] += dy
  }
  // Broad phase for the static blocks. A conservative sphere around the
  // fractured unit stone, plus 10 cm of eye room. Tiny ground cover,
  // scenery and continuous collision sweeps are outside this diagnostic.
  const bins = new Map<number, Boulder[]>()
  const radius = (s: Boulder) => Math.max(...s.scale) * 0.86 + 0.1
  for (const stone of stones) {
    const x = stone.center[0],
      r = radius(stone)
    for (let j = Math.floor((x - r) / 32); j <= Math.floor((x + r) / 32); j++) {
      const list = bins.get(j)
      if (list) list.push(stone)
      else bins.set(j, [stone])
    }
  }
  function clearance([x, y, z]: Vec3, minimum: number) {
    if (!inside(x, z)) return 0
    let top = floor(after, x, z) + minimum
    const blocks = bins.get(Math.floor(x / 32))
    if (blocks)
      for (const stone of blocks) {
        const [a, b, c] = stone.center
        const r = radius(stone)
        const d = r * r - (a - x) ** 2 - (c - z) ** 2
        if (d > 0) top = Math.max(top, b + Math.sqrt(d))
      }
    return Math.max(0, top - y)
  }
  const align = (pose: Pose) => {
    const [x, , z] = pose.eye
    if (inside(x, z)) shift(pose, floor(after, x, z) - floor(before, x, z))
  }
  for (const mark of result.bookmarks ?? []) {
    align(mark)
    shift(mark, clearance(mark.eye, 0.2))
  }
  for (const key of result.camera) align(key)
  const end = result.camera.at(-1)!.at
  let lift = 0
  // Include subframes for short tracking shots. Bound the scan for
  // hour-long documents, while still testing every exported frame.
  const rate = end <= 120 ? fps * 4 : fps
  for (let i = 0; i <= Math.ceil(end * rate); i++) {
    const { eye } = cameraAt(result.camera, Math.min(i / rate, end))
    lift = Math.max(lift, clearance(eye, 0.3))
  }
  if (lift) for (const key of result.camera) shift(key, lift)
  return worldSchema.parse(result)
}
