import { Box3, Line3, Matrix4, Ray, Triangle, Vector3 } from 'three'
import { axle, type Car, joints, pi, type State } from './parts'

type Part = Car['parts'][number]
type Node = { box: Box3; triangles?: Triangle[]; children?: Node[] }
type Collider = {
  id: string
  box: Box3
  points: Vector3[]
  triangles: Triangle[]
  solid: boolean
  depth: number
  tree?: Node
}
type Witness = { a: string; b: string; mm: number; from: number[]; to: number[]; penetration: boolean }
type Pose = { steer: number; travel: number; roll: number; degrees?: number }
type Issue = Witness & { pose: Pose; required: number }
function bounds(triangles: Triangle[]): Node {
  const box = new Box3()
  for (const t of triangles) box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c)
  if (triangles.length <= 6) return { box, triangles }
  const size = box.getSize(new Vector3())
  const axis = size.x >= size.y && size.x >= size.z ? 'x' : size.y > size.z ? 'y' : 'z'
  const key = (t: Triangle) => t.a[axis] + t.b[axis] + t.c[axis]
  const mid = triangles.length >> 1
  triangles.sort((a, b) => key(a) - key(b))
  return { box, children: [bounds(triangles.slice(0, mid)), bounds(triangles.slice(mid))] }
}

export function collider(part: Part, frame = new Matrix4(), solid = true, depth = 0): Collider {
  const world = frame.clone().multiply(part.local)
  const { positions, indices } = part.mesh
  const points = Array.from({ length: positions.length / 3 }, (_, i) =>
    new Vector3()
      .fromArray(positions, 3 * i)
      .applyMatrix4(world)
      .multiplyScalar(1000),
  )
  const triangles: Triangle[] = []
  for (let i = 0; i < indices.length; i += 3)
    triangles.push(new Triangle(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]))
  return { id: part.id, points, triangles, box: new Box3().setFromPoints(points), solid, depth }
}

const axisGap = (a: number, b: number, c: number, d: number) => Math.max(0, c - b, a - d)
function gap2(a: Box3, b: Box3) {
  return (
    axisGap(a.min.x, a.max.x, b.min.x, b.max.x) ** 2 +
    axisGap(a.min.y, a.max.y, b.min.y, b.max.y) ** 2 +
    axisGap(a.min.z, a.max.z, b.min.z, b.max.z) ** 2
  )
}
// With no surface crossing, a connected shell is wholly in or out. Count coincident
// hits once so a ray through a triangulation diagonal has the same parity.
function inside(a: Collider, b: Collider) {
  if (!b.solid || !b.box.containsPoint(a.points[0])) return false
  const ray = new Ray(a.points[0], new Vector3(1, 0.431, 0.738).normalize()),
    v = new Vector3()
  const hits: number[] = []
  for (const t of b.triangles)
    if (ray.intersectTriangle(t.a, t.b, t.c, false, v)) {
      const d = v.distanceTo(ray.origin)
      if (!hits.some((x) => Math.abs(x - d) < 1e-7)) hits.push(d)
    }
  return hits.length % 2 === 1
}

/** Exact nearest points within a search radius in millimetres, including nested shells. */
export function nearest(
  a: Collider,
  b: Collider,
  radius = Infinity,
  mating?: Box3,
): Witness | undefined {
  const search = radius + a.depth + b.depth
  if (gap2(a.box, b.box) > search ** 2) return
  if (mating && (mating.containsBox(a.box) || mating.containsBox(b.box))) return
  let best = search ** 2,
    found = false
  const p = new Vector3(),
    q = new Vector3(),
    u = new Vector3(),
    v = new Vector3(),
    w = new Vector3(),
    ray = new Ray()
  const from = new Vector3(),
    to = new Vector3()
  function take(l: Vector3, r: Vector3) {
    const d = l.distanceToSquared(r)
    if (d <= best && !(mating && (mating.containsPoint(l) || mating.containsPoint(r)))) {
      best = d
      from.copy(l)
      to.copy(r)
      found = true
    }
  }
  function edge(x: Vector3, y: Vector3, t: Triangle, reverse: boolean) {
    t.closestPointToPoint(x, p)
    if (reverse) take(p, x)
    else take(x, p)
    ray.origin.copy(x)
    ray.direction.subVectors(y, x).normalize()
    if (
      ray.intersectTriangle(t.a, t.b, t.c, false, p) &&
      p.distanceToSquared(x) <= y.distanceToSquared(x)
    )
      take(p, p)
  }
  function pair(l: Triangle, r: Triangle) {
    const left = [l.a, l.b, l.c],
      right = [r.a, r.b, r.c]
    for (let i = 0; i < 3; i++) {
      const a = left[i],
        b = left[(i + 1) % 3]
      edge(a, b, r, false)
      edge(right[i], right[(i + 1) % 3], l, true)
      // Only interior minima of the two edge parameters remain after the vertex/face tests.
      u.subVectors(b, a)
      const uu = u.lengthSq()
      for (let j = 0; j < 3; j++) {
        const c = right[j]
        v.subVectors(right[(j + 1) % 3], c)
        w.subVectors(a, c)
        const uv = u.dot(v),
          vv = v.lengthSq(),
          uw = u.dot(w),
          vw = v.dot(w)
        const d = uu * vv - uv * uv
        if (d <= 0) continue
        const s = (uv * vw - vv * uw) / d,
          t = (uu * vw - uv * uw) / d
        if (s > 0 && s < 1 && t > 0 && t < 1)
          take(p.copy(a).addScaledVector(u, s), q.copy(c).addScaledVector(v, t))
      }
    }
  }
  function visit(l: Node, r: Node) {
    if (best === 0 || gap2(l.box, r.box) > best) return
    if (mating && (mating.containsBox(l.box) || mating.containsBox(r.box))) return
    if (l.children) {
      for (const child of l.children) visit(child, r)
      return
    }
    if (r.children) {
      for (const child of r.children) visit(l, child)
      return
    }
    for (const x of l.triangles!)
      for (const y of r.triangles!) {
        pair(x, y)
        if (!best) return
      }
  }
  visit((a.tree ??= bounds(a.triangles)), (b.tree ??= bounds(b.triangles)))
  if (!found) {
    if (mating || (!inside(a, b) && !inside(b, a))) return
    return nearest(a, b)
  }
  const penetration =
    best < 1e-12 ||
    inside(a, b) ||
    inside(b, a) ||
    (a.depth > 0 && a.triangles.some((t) => inSheet(t, to, a.depth))) ||
    (b.depth > 0 && b.triangles.some((t) => inSheet(t, from, b.depth)))
  const mm = penetration ? 0 : Math.sqrt(best)
  if (mm <= radius) return { a: a.id, b: b.id, mm, from: from.toArray(), to: to.toArray(), penetration }
}

// An open liner disallows material only on its declared inside, to the requested depth.
export function inSheet(t: Triangle, point: Vector3, depth: number) {
  const h = t.getNormal(new Vector3()).dot(new Vector3().subVectors(point, t.a))
  return h < 0 && h >= -depth && t.containsPoint(point)
}

function radialRange(shape: Collider) {
  // Project to the wheel's YZ plane. Triangle interiors matter near the inner rim.
  let maximum = 0,
    minimum = Infinity
  const center = new Vector3(),
    p = new Vector3(),
    flat = new Triangle(),
    line = new Line3()
  for (const t of shape.triangles) {
    flat.a.set(0, t.a.y, t.a.z)
    flat.b.set(0, t.b.y, t.b.z)
    flat.c.set(0, t.c.y, t.c.z)
    maximum = Math.max(maximum, flat.a.lengthSq(), flat.b.lengthSq(), flat.c.lengthSq())
    if (flat.getArea() > 1e-10) {
      flat.closestPointToPoint(center, p)
      minimum = Math.min(minimum, p.lengthSq())
    } else {
      for (const [v, w] of [
        [flat.a, flat.b],
        [flat.b, flat.c],
        [flat.c, flat.a],
      ]) {
        if (v.equals(w)) p.copy(v)
        else line.set(v, w).closestPointToPoint(center, true, p)
        minimum = Math.min(minimum, p.lengthSq())
      }
    }
  }
  return { max: Math.sqrt(maximum), min: Math.sqrt(minimum) }
}

function wheelChecks(parts: Map<string, Part>, side: number, end: number) {
  const tag = axle(side, end)
  const get = (name: string) => {
    const part = parts.get(tag + name)
    if (!part) throw Error('Missing moving or fixed part ' + tag + name)
    return part
  }
  const guards = ['WheelHouse', 'Fender', 'Return', 'Lip'].map((name) =>
    collider(get(name), undefined, name === 'WheelHouse', name === 'WheelHouse' ? 0 : 0.4),
  )
  const tire = [...parts.values()].filter(
    (i) => i.parent === tag + 'Hub' && (i.role === 'rubber' || i.role === 'tread'),
  )
  if (!tire.includes(get('Tire'))) throw Error('Missing tire')
  const sphere = Math.max(
    ...tire.map((p) => {
      let r = 0
      const v = new Vector3()
      for (let i = 0; i < p.mesh.positions.length; i += 3)
        r = Math.max(r, v.fromArray(p.mesh.positions, i).applyMatrix4(p.local).length())
      return r * 1000
    }),
  )
  const brakes = ['BrakeCasting', 'BrakeInner', 'BrakeBridge', 'BrakePlate'].map((k) => collider(get(k)))
  const rolling = [
    'Rim',
    'Barrel',
    'Wheel',
    'Rotor',
    ...Array.from({ length: 8 }, (_, i) => 'Blade' + i + 'Cast'),
  ].map(get)
  const wheel = rolling.map((p) => ({ p, shape: collider(p) }))
  const pairs = wheel.flatMap(({ shape, p }) => {
    const r = radialRange(shape)
    return brakes.map((brake) => {
      const s = radialRange(brake)
      const axis = axisGap(shape.box.min.x, shape.box.max.x, brake.box.min.x, brake.box.max.x)
      const distance = Math.hypot(axis, axisGap(r.min, r.max, s.min, s.max))
      const required = p.id.endsWith('Rotor') ? 1 : 2
      return { brake, p, required, distance }
    })
  })
  const checkRoll = new Map<number, { gap: Witness; required: number }[]>()
  const wall = new Map<string, number>()
  return (state: State, frames: ReturnType<typeof joints>) => {
    const pose = { steer: state.steer, travel: state.travel, roll: state.roll }
    const results: Issue[] = []
    const hub = frames.get(tag + 'Hub')!
    const center = new Vector3().setFromMatrixPosition(hub).multiplyScalar(1000)
    for (const guard of guards) {
      // The hub and all tread/sidewall vertices are inside the same sphere for every roll.
      // The inner wall is planar, so use the actual axial support there.
      if (guard.id.endsWith('WheelHouse')) {
        const key = [state.steer, state.roll].join('/')
        if (!wall.has(key)) {
          let gap = Infinity
          const v = new Vector3()
          for (const part of tire) {
            const m = hub.clone().multiply(part.local)
            const xyz = part.mesh.positions
            for (let i = 0; i < xyz.length; i += 3)
              gap = Math.min(gap, side * v.fromArray(xyz, i).applyMatrix4(m).x * 1000)
          }
          wall.set(key, gap - (side > 0 ? guard.box.max.x : -guard.box.min.x))
        }
        if (wall.get(key)! > 7) continue
      } else {
        const p = new Vector3()
        if (
          guard.triangles.every(
            (t) => t.closestPointToPoint(center, p).distanceTo(center) > sphere + 7 + guard.depth,
          )
        )
          continue
      }
      for (const p of tire) {
        const hit = nearest(collider(p, hub), guard, 7)
        if (hit) results.push({ ...hit, required: 5, pose })
        if (hit?.penetration) break
      }
    }
    // Relative to the knuckle, steering and suspension cancel. Only roll remains.
    if (!checkRoll.has(state.roll)) {
      const frame = frames
        .get(tag + 'Knuckle')!
        .clone()
        .invert()
        .multiply(hub)
      const evaluated = []
      for (const { brake, p, required, distance } of pairs) {
        if (distance > required + 2) continue
        const hit = nearest(collider(p, frame), brake, required + 2)
        if (hit) evaluated.push({ gap: hit, required })
      }
      checkRoll.set(state.roll, evaluated)
    }
    for (const { gap, required } of checkRoll.get(state.roll)!) {
      const world = (p: number[]) =>
        new Vector3()
          .fromArray(p)
          .multiplyScalar(0.001)
          .applyMatrix4(frames.get(tag + 'Knuckle')!)
          .multiplyScalar(1000)
          .toArray()
      results.push({ ...gap, required, pose, from: world(gap.from), to: world(gap.to) })
    }
    return results
  }
}

// Permitted motion is described by a volume at the mating surface, in drawing
// coordinates. A vertex outside that volume is still checked against its mate.
function matingVolume(prefix: string, side: number, moving: string, fixed: string) {
  const a = moving.slice((prefix + 'Door').length),
    b = fixed.slice((prefix + 'Body').length)
  function region(x: number, X: number, y: number, Y: number, z: number, Z: number) {
    return new Box3(new Vector3(side > 0 ? x : -X, y, z), new Vector3(side > 0 ? X : -x, Y, Z))
  }
  if ((a === 'Pin0' && b === 'Hinge0') || (a === 'Pin1' && b === 'Hinge1')) {
    const h = a === 'Pin0' ? 411 : 540
    return region(811, 839, h - 35, h + 35, 704, 732)
  }
  if (/^(Skin|LowerGap|WaistReturn|Return[01])$/.test(a)) {
    if (b === 'Seal0') return region(645, 865, 315, 930, -488, -470)
    if (b === 'Seal1') return region(645, 865, 315, 930, 650, 670)
  }
  if (a === 'LowerGap' && (b === 'Rocker' || b === 'FrontQuarter'))
    return region(830, 870, 320, 335, -490, 680)
  if ((a === 'WindowFoot0' || a === 'WindowJamb1') && b === 'FrontWeb')
    return region(630, 807, 854, 1325, 225, 690)
  if (
    /^Window(Foot1|Jamb[01])$/.test(a) &&
    (/^(SideHeader|Gutter|RoofRail)$/.test(b) || /^Top(Headliner|Roof)$/.test(fixed))
  )
    return region(615, 703, 1250, 1340, -500, 288)
}

function doorChecks(parts: Map<string, Part>, side: number) {
  const prefix = side < 0 ? 'Left' : 'Right'
  const door = 'door' + side
  const moving = [...parts.values()].filter((p) => p.parent === door || p.parent === 'mirror' + side)
  // Rubber sealing strips and pivot pins mate their corresponding jambs. Test the
  // structural skins, side glass, mirror and hardware against their fixed neighbours.
  const fixed = [...parts.values()]
    .filter(
      (p) =>
        p.parent === 'body' &&
        (p.id.startsWith(prefix + 'Body') ||
          /^(TopRoof|TopHeadliner|TopScreen|TopCowl|CabinDash|CabinFloor)$/.test(p.id) ||
          p.id === 'TopScreenPillar' + side ||
          p.id === prefix + 'FrontFender' ||
          p.id === prefix + 'RearFender'),
    )
    .map((p) =>
      collider(
        p,
        undefined,
        /BodyJamb|Dash|Cowl|Floor|Threshold/.test(p.id),
        /Fender|Web|Roof|Header|Quarter|Rocker|Return/.test(p.id) ? 0.4 : 0,
      ),
    )
  if (!moving.some((p) => p.id === prefix + 'DoorSkin') || !fixed.length)
    throw Error('Incomplete door assembly')
  return (state: State, frames: ReturnType<typeof joints>) => {
    const results: Issue[] = []
    const pose = { steer: 0, travel: 0, roll: 0, degrees: side < 0 ? state.door : state.rightDoor }
    for (const p of moving) {
      const shell = /Skin$|Window$|WaistReturn$/.test(p.id)
      const a = collider(
        p,
        frames.get(p.parent),
        !shell && !/Number|WindowJamb|WindowFoot|LowerGap|Pin[01]/.test(p.id),
        shell ? 0.4 : 0,
      )
      for (const b of fixed) {
        if (gap2(a.box, b.box) > 3.8 ** 2) continue
        const gap = nearest(a, b, 3, matingVolume(prefix, side, a.id, b.id))
        if (gap) results.push({ ...gap, pose, required: 1 })
      }
    }
    return results
  }
}

export function checkClearance(car: Car, refinement = 4) {
  if (!Number.isInteger(refinement) || refinement < 0 || refinement > 4)
    throw Error('Invalid subdivision depth')
  const parts = new Map(car.parts.map((p) => [p.id, p]))
  const rows: Issue[] = []
  const counts = { front: 0, rear: 0, door: 0, additional: 0 }
  const setup = { ...car.state, steer: 0, travel: 0, door: 0, rightDoor: 0, roll: 0 }
  // Refine only along adjacent grid edges whose endpoints have a close pair.
  // The last roll wraps around to zero. This remains a sampled clearance check.
  function schedule(kind: 'front' | 'rear' | 'door', check: ReturnType<typeof doorChecks>) {
    const seen = new Map<string, boolean>()
    function sample(s: State, extra: boolean) {
      const key = [s.steer, s.travel, s.roll % (2 * pi), s.door, s.rightDoor].join('/')
      if (seen.has(key)) return seen.get(key)!
      counts[extra ? 'additional' : kind]++
      const close = check(s, joints(s))
      rows.push(...close)
      seen.set(key, close.length > 0)
      return close.length > 0
    }
    return function sweep(
      s: State,
      axis: 'roll' | 'steer' | 'travel' | 'door' | 'rightDoor',
      values: number[],
    ) {
      const pose = (v: number) => ({ ...s, [axis]: v })
      function divide(l: number, r: number, left: boolean, right: boolean, depth: number) {
        if (depth === refinement || !(left || right)) return
        const mid = (l + r) * 0.5
        const near = sample(pose(mid), true)
        divide(l, mid, left, near, depth + 1)
        divide(mid, r, near, right, depth + 1)
      }
      const near = values.map((v) => sample(pose(v), false))
      for (let i = 1; i < values.length; i++) divide(values[i - 1], values[i], near[i - 1], near[i], 0)
    }
  }
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const sweep = schedule(end > 0 ? 'front' : 'rear', wheelChecks(parts, side, end))
      const turns = end > 0 ? [-0.55, -0.275, 0, 0.275, 0.55] : [0]
      const stroke = [-30, 0, 30],
        rolls = Array.from({ length: 9 }, (_, i) => (i * pi) / 4)
      for (const steer of turns)
        for (const travel of stroke) sweep({ ...setup, steer, travel }, 'roll', rolls)
      for (const roll of rolls.slice(0, -1)) {
        for (const steer of turns) sweep({ ...setup, steer, roll }, 'travel', stroke)
        if (end > 0) for (const travel of stroke) sweep({ ...setup, travel, roll }, 'steer', turns)
      }
    }
    const sweep = schedule('door', doorChecks(parts, side))
    sweep(
      setup,
      side < 0 ? 'door' : 'rightDoor',
      Array.from({ length: 27 }, (_, i) => i * 2.5),
    )
  }
  const failures = rows.filter((r) => r.mm < r.required)
  return {
    counts,
    failures,
    near: rows.length,
    close: rows,
    refinement,
    passed: failures.length === 0 && (refinement === 4 || rows.length === 0),
  }
}
