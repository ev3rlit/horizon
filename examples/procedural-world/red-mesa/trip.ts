/** An optional demonstration driver. It can only send throttle, steer and brake.
 * @module */
import type { DriveControl, DriveState } from '@everlight/procedural-world/runtime'
import type { Landscape, Road, Point } from '@everlight/procedural-world/terrain'

type Waypoint = Pick<Point, 'x' | 'z'> & { stage: string; speed: number }
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(x, b))
const smooth = (t: number) => t * t * (3 - 2 * t)
function route(land: Landscape, visitYard: boolean, start: number) {
  const finish = start
  const points: Waypoint[] = []
  const { main, side, junctionS } = land
  const add = (p: Pick<Point, 'x' | 'z'>, stage: string, speed: number) => {
    const tail = points.at(-1)
    if (!tail || Math.hypot(tail.x - p.x, tail.z - p.z) > 0.01)
      points.push({ x: p.x, z: p.z, stage, speed })
  }
  function lane(
    road: Road,
    from: number,
    to: number,
    t0: number,
    t1: number,
    speed: number,
    stage: string,
  ) {
    const count = Math.max(1, Math.ceil(Math.abs(to - from) / 1.4))
    for (let i = 0; i <= count; i++) {
      const u = i / count
      add(road.point(from + u * (to - from), t0 + (t1 - t0) * smooth(u)), stage, speed)
    }
  }
  // Shift sideways inside the apron, turn a half circle and line up in the opposite lane.
  function turn(road: Road, direction: number, stage: string, extension = 0) {
    const s = direction > 0 ? road.length : 0
    const station = road.at(s),
      lane = (direction * road.laneM) / 2,
      r = 7.7,
      run = 16
    const addLocal = (l: number, t: number) =>
      add(
        {
          x: station.x + direction * (l * station.fx - t * station.fz),
          z: station.z + direction * (l * station.fz + t * station.fx),
        },
        stage,
        4.8,
      )
    if (extension > run) for (let i = 0; i < extension - run; i++) addLocal(i, direction * lane)
    for (let i = 0; i <= 16; i++)
      addLocal(extension - run + i, direction * lane + (r - direction * lane) * smooth(i / run))
    for (let i = 1; i <= 36; i++)
      addLocal(extension + r * Math.sin((Math.PI * i) / 36), r * Math.cos((Math.PI * i) / 36))
    for (let i = 1; i <= 16; i++) addLocal(extension - i, -r + (r - direction * lane) * smooth(i / run))
    if (extension > run) for (let i = extension - run; i >= 0; i--) addLocal(i, -direction * lane)
  }
  // The two fillets are driver targets inside the actual T junction. They change
  // driver intent only; no projection or correction of the simulated vehicle.
  function access(reverse: boolean) {
    const a = reverse ? side.point(5, -0.7) : main.point(junctionS - 9, 0.7)
    const b = reverse ? main.point(junctionS + 9, 0.7) : side.point(5, 0.7)
    const f = reverse ? side.at(5) : main.at(junctionS - 9)
    const g = reverse ? main.at(junctionS + 9) : side.at(5)
    const h = reverse ? -4.5 : 4.5
    for (let i = 0; i <= 16; i++) {
      const t = i / 16,
        u = 1 - t
      const cubic = (x: number, y: number, m: number, n: number) =>
        u * u * u * x + 3 * u * u * t * (x + m * h) + 3 * u * t * t * (y - 4.5 * n) + t * t * t * y
      add(
        { x: cubic(a.x, b.x, f.fx, g.fx), z: cubic(a.z, b.z, f.fz, g.fz) },
        reverse ? 'merge' : 'exit',
        4.2,
      )
    }
  }
  const w = main.laneM / 2,
    v = side.laneM / 2
  if (visitYard && start < junctionS - 30) {
    lane(main, start, junctionS - 29, w, w, 17, 'approach')
    lane(main, junctionS - 29, junctionS - 9, w, 0.7, 7, 'approach')
    access(false)
    lane(side, 5, 23, 0.7, v, 6, 'access')
    lane(side, 23, side.length, v, v, 10, 'access')
    turn(side, 1, 'yard', 24)
    lane(side, side.length, 23, -v, -v, 10, 'return-access')
    lane(side, 23, 5, -v, -0.7, 6, 'return-access')
    access(true)
    lane(main, junctionS + 9, junctionS + 29, 0.7, w, 7, 'merge')
    start = junctionS + 29
  }
  lane(main, start, main.length - 16, w, w, 17, 'outbound')
  turn(main, 1, 'south-turn')
  lane(main, main.length - 16, 16, -w, -w, 17, 'inbound')
  turn(main, -1, 'north-turn')
  lane(main, 16, finish, w, w, 15, 'finish')
  points.at(-1)!.speed = 0
  for (let i = points.length - 2; i >= 0; i--) {
    const a = points[i],
      b = points[i + 1],
      d = Math.hypot(a.x - b.x, a.z - b.z)
    a.speed = Math.min(a.speed, Math.sqrt(b.speed * b.speed + 5 * d))
  }
  return points
}

/** Generate explicit steering and pedal commands for a reproducible optional test drive. */
export function createTrip(land: Landscape, options: { visitYard?: boolean; start?: number } = {}) {
  const points = route(land, options.visitYard ?? true, options.start ?? 250)
  let index = 0,
    done = false
  function progress() {
    return { stage: points[index].stage, done, index, count: points.length }
  }
  function control(s: DriveState): DriveControl {
    const [x, z] = s.rearXZ
    const distance = (p: Waypoint) => Math.hypot(p.x - x, p.z - z)
    const initial = index
    for (let i = index + 1; i <= Math.min(points.length - 1, initial + 6); i++) {
      if (distance(points[i]) < distance(points[index])) index = i
    }
    const here = points[index],
      v = s.vMps
    const look = clamp(Math.abs(v) * 0.61, 3.3, 11)
    let target = index
    while (target + 1 < points.length && distance(points[target]) < look) target++
    const goal = points[target],
      lateral = (goal.x - x) * Math.cos(s.yawRad) + (goal.z - z) * Math.sin(s.yawRad)
    const curvature = (2 * lateral) / Math.max(1, distance(goal) ** 2)
    const steerRad = clamp(Math.atan(curvature * s.wheelbase), -0.55, 0.55)
    const end = index >= points.length - 1
    const goalSpeed = Math.min(here.speed, Math.sqrt(4.8 / Math.max(Math.abs(curvature), 0.001)))
    const acceleration = clamp((goalSpeed - v) * 2.2, -6, 3)
    if (end && Math.abs(v) < 1e-6) done = true
    return {
      steerRad,
      throttle: Math.max(0, acceleration / 3),
      brake: end ? 1 : Math.max(0, -acceleration / 6),
      gear: 'forward',
    }
  }
  return { control, progress }
}
