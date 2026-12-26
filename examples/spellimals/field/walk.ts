import type { Place, Travel } from '../campaign/types'
import { completed, distance, worldGround, spotsFor, type GroundPoint } from './model'
import { insideTile, locate, toWorld } from './world'

const hz = 60
const stepLength = 3.6 / hz
export const companionGap = 1.42
const tailLength = 2 * companionGap
type Print = GroundPoint & { facing: number; at: number }

// Keep all motion and follower samples in the one continuous world. Only
// interactions and save data use coordinates relative to their region.
export function walker() {
  let travel: Travel | undefined
  let points: ReturnType<typeof spotsFor> = []
  let floor = worldGround()
  let current: Place = { x: -8, z: 0, region: 'farm', facing: 0 }
  let head = toWorld(current.region, current)
  let path: GroundPoint[] = []
  let elapsed = 0
  let steps = 0
  let moving = 0
  let trail: Print[] = []
  function start(p: Place) {
    current = { ...p }
    head = toWorld(p.region, p)
    steps = elapsed = moving = 0
    path = []
    trail = [{ ...head, facing: p.facing, at: 0 }]
    const angles = [1.24, -1.24, 0, Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI / 4, -Math.PI / 4]
    for (const turn of angles) {
      const facing = p.facing + turn
      const back = {
        x: head.x - Math.sin(facing) * tailLength,
        z: head.z - Math.cos(facing) * tailLength,
      }
      if (!floor.clear(head, back)) continue
      trail.unshift({ ...back, at: -tailLength, facing })
      break
    }
  }
  function sync(t: Travel, reset = false) {
    const p = t.position
    const saved = toWorld(p.region, p)
    floor = worldGround(completed(t, 0))
    // A committed position can be the current footstep, or the previous
    // checkpoint when the player is still moving. Neither is a teleport.
    if (
      reset ||
      !travel ||
      t.trip !== travel.trip ||
      (distance(saved, head) > 1e-6 &&
        distance(saved, toWorld(travel.position.region, travel.position)) > 1e-6 &&
        !trail.some((p) => p.at >= 0 && distance(saved, p) < 1e-6))
    )
      start(p)
    travel = t
    points = spotsFor(t, current.region)
  }
  function walkTo(target: GroundPoint, region = current.region) {
    path = insideTile(target) ? floor.route(head, toWorld(region, target)) : []
    return path.length > 0
  }
  function advance(dx: number, dz: number) {
    const target = path[0]
    if (target) {
      dx = target.x - head.x
      dz = target.z - head.z
    }
    const len = Math.hypot(dx, dz)
    const ratio = stepLength / Math.max(len, target ? stepLength : 1)
    const p = len > 0 ? floor.move(head, { x: head.x + dx * ratio, z: head.z + dz * ratio }) : head
    const delta = distance(p, head)
    moving += (delta / stepLength - moving) * 0.25
    if (target && (distance(p, target) < 1e-6 || delta < 1e-9)) path.shift()
    if (delta < 1e-9) return
    steps += delta
    const facing = Math.atan2(p.x - head.x, p.z - head.z)
    const next = locate(p.x, p.z)
    if (travel && next.region !== current.region) points = spotsFor(travel, next.region)
    current = { ...next, facing }
    head = p
    trail.push({ ...p, facing, at: steps })
    while (trail.length > 2 && trail[1].at < steps - tailLength) trail.shift()
  }
  function step(x: number, z: number, seconds: number, yaw = 0) {
    if (!Number.isFinite(seconds + x + z + yaw) || seconds <= 0) return
    if (x || z) path = []
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    elapsed += seconds * hz
    while (elapsed >= 1) {
      advance(c * x + s * z, c * z - s * x)
      elapsed--
    }
  }
  function sample(behind: number) {
    const want = steps - behind
    for (let i = trail.length - 1; i > 0; i--) {
      const a = trail[i - 1],
        b = trail[i]
      if (want < a.at) continue
      const f = (want - a.at) / (b.at - a.at)
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, facing: b.facing }
    }
    return trail[0] ?? { ...head, facing: current.facing }
  }
  function nearby(id?: string) {
    const available = points.filter(
      (p) =>
        (!id || p.id === id) &&
        distance(current, p) <= 1.2 + 1e-8 &&
        floor.clear(head, toWorld(current.region, p)),
    )
    return available.sort(
      (a, b) =>
        distance(current, a) - distance(current, b) ||
        Number(b.id === travel?.tracked) - Number(a.id === travel?.tracked) ||
        a.id.localeCompare(b.id),
    )[0]
  }
  return {
    sync,
    step,
    walkTo,
    aim(target: GroundPoint) {
      path = floor.approach(head, target)
    },
    destination: () => path.at(-1),
    nearby,
    sample,
    stop: () => {
      path = []
    },
    walking: () => path.length > 0,
    place: () => ({ ...current }),
    spots: () => points,
    get moving() {
      return moving
    },
    get steps() {
      return steps
    },
  }
}
