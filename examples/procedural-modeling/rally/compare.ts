// Validation only. The assembly never imports the silhouettes or derives panels from them.
import { Box3, Matrix4, Quaternion, Ray, Vector3 } from 'three'
import {
  repickModelFace,
  type ArtifactMesh,
  type ModelArtifact,
} from '../../../packages/engine/src/modeling/index.js'
import type { Camera } from '../../../packages/rendering/src/host/index.js'
import { motion, camera, type Shot } from './camera.js'
import { rallyLod } from './lod.js'
import datum from '../../../docs/features/procedural-modeling/verification/v3/design/datum.json' with { type: 'json' }
import { matrix, type Car } from './parts.js'

type Point = [number, number]
type Line = [Point, Point]
type Axis = keyof typeof datum.masks
const { width, height, bodyPixels, sideTargetHeight } = datum.camera
const px = bodyPixels / datum.vehicle.length
const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
function distance2([x, y]: Point, [[a, b], [c, d]]: Line) {
  const u = c - a,
    v = d - b
  const t = Math.min(1, Math.max(0, ((x - a) * u + (y - b) * v) / (u * u + v * v || 1)))
  return (x - a - t * u) ** 2 + (y - b - t * v) ** 2
}
function image(axis: Axis, u: number, v: number): Point {
  return [width / 2 + u * px, height / 2 - (v - (axis === 'plan' ? 0 : sideTargetHeight)) * px]
}
function reference(axis: Axis) {
  const tokens = datum.masks[axis].split(/\s+/)
  const point = () => image(axis, Number(tokens.shift()), Number(tokens.shift()))
  if (tokens.shift() !== 'M') throw Error('Expected closed outline')
  const first = point(),
    lines: Line[] = []
  let a = first
  function curve(a: Point, b: Point, c: Point, d: Point) {
    if (Math.max(distance2(b, [a, d]), distance2(c, [a, d])) <= 0.05 ** 2) {
      lines.push([a, d])
      return
    }
    const p = mid(a, b),
      q = mid(b, c),
      r = mid(c, d),
      l = mid(p, q),
      h = mid(q, r),
      center = mid(l, h)
    curve(a, p, l, center)
    curve(center, h, r, d)
  }
  while (tokens.length) {
    const op = tokens.shift()
    if (op === 'Z') {
      if (a[0] !== first[0] || a[1] !== first[1]) lines.push([a, first])
      return lines
    }
    if (op === 'L') {
      const d = point()
      lines.push([a, d])
      a = d
    } else if (op === 'C') {
      const b = point(),
        c = point(),
        d = point()
      curve(a, b, c, d)
      a = d
    } else throw Error('Unknown outline command')
  }
  throw Error('Open outline')
}

// Scan convert the actual union at two samples per pixel in each direction. Only
// outside-connected empty cells contribute edges, preserving the open wheel arches.
function outline(car: Car, axis: Axis): Line[] {
  const w = 2 * width,
    h = 2 * height
  const grid = new Uint8Array(w * h)
  function fill(a: Point, b: Point, c: Point) {
    if (a[1] > b[1]) [a, b] = [b, a]
    if (b[1] > c[1]) [b, c] = [c, b]
    if (a[1] > b[1]) [a, b] = [b, a]
    const x = (p: Point, q: Point, y: number) =>
      Math.ceil(p[0] + (q[0] - p[0]) * ((y + 0.5 - p[1]) / (q[1] - p[1])) - 0.5)
    for (let y = Math.ceil(a[1] - 0.5); y < c[1] - 0.5; y++) {
      const left = x(a, c, y)
      const right = y + 0.5 < b[1] ? x(a, b, y) : x(b, c, y)
      grid.fill(1, y * w + Math.min(left, right), y * w + Math.max(left, right))
    }
  }
  for (const i of car.artifact().instances) {
    // The two underfloor liners span the axles. Only painted sills and apron skins
    // belong to the body mask, otherwise the liners close both wheel openings.
    if (
      i.material !== 'body' &&
      !/^(TopRoof|LeftBodyRoofRail|RightBodyRoofRail|RearBrightwork|FrontOverrider-?1)$/.test(i.id)
    )
      continue
    const m = matrix(i.matrix),
      p = i.mesh.positions
    const xy: Point[] = []
    for (let n = 0; n < p.length; n += 3) {
      const v = new Vector3().fromArray(p, n).applyMatrix4(m).multiplyScalar(1000)
      const [u, t] = datum.axesUV[axis].map((k) => ({ X: v.x, '-X': -v.x, Y: v.y, '-Z': -v.z })[k]!)
      const [x, y] = image(axis, u, t)
      if (!(x > 1 && x < width - 1 && y > 1 && y < height - 1)) throw Error('Clipped mask')
      xy.push([x * 2, y * 2])
    }
    const idx = i.mesh.indices
    for (let j = 0; j < idx.length; j += 3) fill(xy[idx[j]], xy[idx[j + 1]], xy[idx[j + 2]])
  }
  const stack = [0]
  while (stack.length) {
    const pos = stack.pop()!
    if (grid[pos]) continue
    const start = pos - (pos % w)
    let left = pos,
      right = pos
    while (left > start && !grid[left - 1]) left--
    while (right + 1 < start + w && !grid[right + 1]) right++
    grid.fill(2, left, right + 1)
    for (const dy of [-w, w]) {
      let gap = false
      for (let i = left + dy; i <= right + dy; i++) {
        const empty = grid[i] === 0
        if (!gap && empty) stack.push(i)
        gap = empty
      }
    }
  }
  const edges: Line[] = []
  for (let j = w; j < grid.length - w; j++) {
    if (grid[j] !== 1) continue
    const x = (j % w) / 2,
      y = Math.floor(j / w) / 2
    if (grid[j - 1] === 2)
      edges.push([
        [x, y],
        [x, y + 0.5],
      ])
    if (grid[j + 1] === 2)
      edges.push([
        [x + 0.5, y],
        [x + 0.5, y + 0.5],
      ])
    if (grid[j - w] === 2)
      edges.push([
        [x, y],
        [x + 0.5, y],
      ])
    if (grid[j + w] === 2)
      edges.push([
        [x, y + 0.5],
        [x + 0.5, y + 0.5],
      ])
  }
  if (!edges.length) throw Error('Empty outline')
  return edges
}

// The tree only prunes impossible closest segments; distances are to the segment,
// not to its midpoint or the nearest sampled vertex.
function indexLines(lines: Line[]): (point: Point, best: number) => number {
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity
  for (const pair of lines)
    for (const [x, y] of pair) {
      l = Math.min(l, x)
      r = Math.max(r, x)
      t = Math.min(t, y)
      b = Math.max(b, y)
    }
  const axis = r - l > b - t ? 0 : 1
  if (lines.length <= 8)
    return (p, best) => {
      for (const line of lines) best = Math.min(best, distance2(p, line))
      return best
    }
  const sorted = lines.toSorted((a, b) => a[0][axis] + a[1][axis] - b[0][axis] - b[1][axis])
  const n = Math.floor(sorted.length / 2),
    split = sorted[n][0][axis]
  const a = indexLines(sorted.slice(0, n)),
    d = indexLines(sorted.slice(n))
  return (p, best) => {
    const [x, y] = p
    if (Math.max(l - x, 0, x - r) ** 2 + Math.max(t - y, 0, y - b) ** 2 >= best) return best
    return p[axis] < split ? d(p, a(p, best)) : a(p, d(p, best))
  }
}
type Sample = (x: number, y: number, distance: number) => void
type ObserveMask = (axis: Axis, source: 'actual' | 'required', ...sample: Parameters<Sample>) => void
function directed(from: Line[], to: Line[], observe?: Sample) {
  const nearest = indexLines(to)
  const values: number[] = []
  let max = -1,
    worst: Point = [0, 0],
    offset = 0
  for (const [[x, y], [u, v]] of from) {
    const length = Math.hypot(u - x, v - y)
    while (offset < length) {
      const p: Point = [x + (offset * (u - x)) / length, y + (offset * (v - y)) / length]
      const distance = Math.sqrt(nearest(p, Infinity))
      if (distance > max) {
        max = distance
        worst = p
      }
      values.push(distance)
      observe?.(p[0], p[1], distance)
      offset += 0.5
    }
    offset -= length
  }
  values.sort((a, b) => a - b)
  return { p95: values[Math.ceil(0.95 * values.length) - 1], max, worst, samples: values.length }
}
function compareMask(
  car: Car,
  key: Axis,
  save?: (key: Axis, svg: string) => void,
  observe?: ObserveMask,
) {
  const target = reference(key),
    seen = outline(car, key)
  const actual = directed(seen, target, observe?.bind(null, key, 'actual')),
    required = directed(target, seen, observe?.bind(null, key, 'required'))
  const p95 = Math.max(actual.p95, required.p95),
    max = Math.max(actual.max, required.max)
  if (save) {
    const path = (lines: Line[]) => lines.map(([a, b]) => 'M' + a.join(',') + 'L' + b.join(',')).join('')
    const [x, y] = max === actual.max ? actual.worst : required.worst
    save(
      key,
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#101c21"/>
    <g font-family="sans-serif" fill="#eef6f8" font-size="50">
      <text x="90" y="110">Rally 07   /   A · ${key}   /   p95 ${p95.toFixed(2)} px   /   max ${max.toFixed(2)} px</text>
      <text x="90" y="2070" fill="#63d5c8">Reference</text><text x="450" y="2070" fill="#ffbc73">Projected mesh</text>
    </g>
    <g stroke-width="4" fill="none" stroke-linecap="round">
      <path d="${path(target)}" stroke="#63d5c8"/>
      <path d="${path(seen)}" stroke="#ffbc73"/>
      <circle cx="${x}" cy="${y}" r="25" stroke="#ff5773"/>
    </g></svg>`,
    )
  }
  return { p95, max, actual, required, pass: p95 <= 2 && max <= 5 }
}
export function compareMasks(car: Car, save?: (key: Axis, svg: string) => void, observe?: ObserveMask) {
  if (car.state.flare || car.state.door || car.state.rightDoor)
    throw Error('Closed baseline body required')
  return {
    side: compareMask(car, 'side', save, observe),
    plan: compareMask(car, 'plan', save, observe),
    front: compareMask(car, 'front', save, observe),
    rear: compareMask(car, 'rear', save, observe),
  }
}

// Independent triangle readback on the CPU. Cache object-space clusters, never a
// world transform or selection from another frame. Both versions share vertices.
const bounds = new WeakMap<ArtifactMesh, Box3>()
function localBounds(mesh: ArtifactMesh) {
  let box = bounds.get(mesh)
  if (!box) {
    box = new Box3().setFromArray(mesh.positions)
    bounds.set(mesh, box)
  }
  return box
}
type ObjectInView = {
  id: string
  world: Matrix4
  box: Box3
  full: ArtifactMesh
  current: ArtifactMesh
  inverse?: Matrix4
}
function pair(full: ModelArtifact, current: ModelArtifact) {
  if (full.revision !== current.revision || full.instances.length !== current.instances.length)
    throw Error('Mismatched assembly')
  return full.instances.map(({ id, matrix: m, mesh }, k): ObjectInView => {
    const item = current.instances[k]
    if (item.id !== id || item.matrix !== m || item.mesh.positions !== mesh.positions)
      throw Error('Only index reduction may alter this pair')
    const world = matrix(m)
    return {
      id,
      world,
      box: localBounds(mesh).clone().applyMatrix4(world),
      full: mesh,
      current: item.mesh,
    }
  })
}
const batch = 3 * 48
const clusters = new WeakMap<ArtifactMesh, Box3[]>()
function groups(mesh: ArtifactMesh) {
  let boxes = clusters.get(mesh)
  if (boxes) return boxes
  const point = new Vector3(),
    indices = mesh.indices
  boxes = []
  for (let offset = 0; offset < indices.length; offset += batch) {
    const box = new Box3()
    for (let j = offset; j < Math.min(offset + batch, indices.length); j++)
      box.expandByPoint(point.fromArray(mesh.positions, 3 * indices[j]))
    boxes.push(box)
  }
  clusters.set(mesh, boxes)
  return boxes
}
type Hit = { id: string | null; distance: number; triangle: number; ambiguous: boolean }
function selection(full: ModelArtifact, items: ObjectInView[], camera: Camera) {
  const world = new Ray(new Vector3(...camera.position)),
    local = new Ray()
  const rotation = new Quaternion(...camera.rotation),
    focal = 540 / Math.tan(camera.fov / 2)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    p = new Vector3()
  function nearest(item: ObjectInView, mesh: ArtifactMesh, target: Hit, near: number) {
    const { positions, indices } = mesh
    const boxes = groups(mesh)
    for (let k = 0; k < boxes.length; k++) {
      if (!local.intersectsBox(boxes[k])) continue
      for (let j = k * batch; j < Math.min((k + 1) * batch, indices.length); j += 3) {
        a.fromArray(positions, indices[j] * 3)
        b.fromArray(positions, indices[j + 1] * 3)
        c.fromArray(positions, indices[j + 2] * 3)
        if (!local.intersectTriangle(a, b, c, false, p)) continue
        const distance = world.origin.distanceTo(p.applyMatrix4(item.world))
        if (distance < near || distance > 100) continue
        const tied = Math.abs(distance - target.distance) <= 1e-5
        if (tied) target.ambiguous = true
        if (distance >= target.distance) continue
        target.distance = distance
        target.id = item.id
        target.triangle = j / 3
        target.ambiguous = tied
      }
    }
  }
  function empty(): Hit {
    return { id: null, distance: Infinity, triangle: -1, ambiguous: false }
  }
  return (u: number, v: number, skip?: Set<string>) => {
    world.direction.set(((u - 0.5) * 1920) / focal, ((0.5 - v) * 1080) / focal, -1)
    const near = camera.near * world.direction.length()
    world.direction.normalize().applyQuaternion(rotation)
    const same = empty(),
      reference = empty(),
      level = empty()
    for (const item of items) {
      if (skip?.has(item.id) || !world.intersectsBox(item.box)) continue
      item.inverse ??= item.world.clone().invert()
      local.copy(world).applyMatrix4(item.inverse)
      if (item.current === item.full) nearest(item, item.full, same, near)
      else {
        nearest(item, item.full, reference, near)
        nearest(item, item.current, level, near)
      }
    }
    const best = (hit: Hit) => {
      const chosen = same.distance < hit.distance ? same : hit
      return Math.abs(same.distance - hit.distance) <= 1e-5 ? { ...chosen, ambiguous: true } : chosen
    }
    const goal = best(reference),
      shown = best(level)
    const expected = goal.id
    if (!shown.id) return { expected, selected: null, matches: expected === null }
    const repicked = repickModelFace(full, {
      revision: full.revision,
      instance: shown.id,
      origin: world.origin.toArray(),
      direction: world.direction.toArray(),
      near,
    })
    if (!repicked.ok) throw Error(repicked.error.code)
    const hit = repicked.value
    return {
      expected,
      selected: hit.instance,
      matches: expected === hit.instance && (goal.ambiguous || goal.triangle === hit.triangle),
    }
  }
}

// Compare the union of the two projections at the fixed 1080p pixel centres.
// Shared triangles are rasterised once, writing both bits. Unchanged frames have
// identical buffers, placements and camera, so their difference is exactly zero.
const W = 1920,
  H = 1080
function raster(grid: Uint8Array, xy: Float64Array, indices: Uint32Array, bit: number) {
  for (let j = 0; j < indices.length; j += 3) {
    let a = indices[j] * 2,
      b = indices[j + 1] * 2,
      c = indices[j + 2] * 2
    if (xy[a + 1] > xy[b + 1]) {
      const t = a
      a = b
      b = t
    }
    if (xy[b + 1] > xy[c + 1]) {
      const t = b
      b = c
      c = t
    }
    if (xy[a + 1] > xy[b + 1]) {
      const t = a
      a = b
      b = t
    }
    const top = xy[a + 1],
      middle = xy[b + 1],
      bottom = xy[c + 1]
    for (let y = Math.max(Math.ceil(top - 0.5), 0); y < Math.min(bottom - 0.5, H); y++) {
      const v = y + 0.5
      const l = Math.ceil(xy[a] + (xy[c] - xy[a]) * ((v - top) / (bottom - top)) - 0.5)
      const r = Math.ceil(
        (v < middle
          ? xy[a] + (xy[b] - xy[a]) * ((v - top) / (middle - top))
          : xy[b] + (xy[c] - xy[b]) * ((v - middle) / (bottom - middle))) - 0.5,
      )
      const end = Math.min(W, Math.max(l, r)) + y * W
      for (let pos = Math.max(0, Math.min(l, r)) + y * W; pos < end; pos++) grid[pos] |= bit
    }
  }
}
// Every interior background pixel must survive. Test connectivity on the two
// projected unions separately, so a hole opening to the exterior also fails.
function sameHoles(grid: Uint8Array, x0: number, y0: number, x1: number, y1: number) {
  const start = (y0 - 1) * W + x0 - 1
  for (const bit of [1, 2]) {
    const mark = bit << 2,
      seen = bit | mark
    const stack = [start]
    grid[start] |= mark
    const visit = (p: number) => {
      if (!(grid[p] & seen)) {
        grid[p] |= mark
        stack.push(p)
      }
    }
    while (stack.length) {
      const p = stack.pop()!,
        x = p % W
      if (x > x0 - 1) visit(p - 1)
      if (x < x1 + 1) visit(p + 1)
      if (p >= y0 * W) visit(p - W)
      if (p < (y1 + 1) * W) visit(p + W)
    }
  }
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const bits = grid[y * W + x]
      if (!(bits & 5) !== !(bits & 10)) return false
    }
  return true
}
function contourCheck() {
  const grid = new Uint8Array(W * H)
  let xy = new Float64Array()
  const edge = (i: number, bit: number) =>
    Boolean(grid[i] & bit && !(grid[i - 1] & grid[i + 1] & grid[i - W] & grid[i + W] & bit))
  return (items: ObjectInView[], camera: Camera) => {
    let errorPx = 0,
      worst: Point | null = null
    if (!items.some((i) => i.full !== i.current)) return { errorPx, worst, openings: true }
    const eye = new Matrix4()
      .makeRotationFromQuaternion(new Quaternion(...camera.rotation))
      .setPosition(...camera.position)
      .invert()
    const focal = 540 / Math.tan(camera.fov / 2),
      v = new Vector3()
    grid.fill(0)
    let x0 = W,
      y0 = H,
      x1 = 0,
      y1 = 0
    for (const item of items) {
      const view = new Matrix4().multiplyMatrices(eye, item.world),
        p = item.full.positions
      if (xy.length < (p.length * 2) / 3) xy = new Float64Array((p.length * 2) / 3)
      for (let i = 0, k = 0; i < p.length; i += 3, k += 2) {
        v.fromArray(p, i).applyMatrix4(view)
        if (-v.z <= camera.near) throw Error('Reduction at near plane')
        const x = W / 2 - (focal * v.x) / v.z,
          y = H / 2 + (focal * v.y) / v.z
        xy[k] = x
        xy[k + 1] = y
        {
          x0 = Math.min(x0, x)
          y0 = Math.min(y0, y)
          x1 = Math.max(x1, x)
          y1 = Math.max(y1, y)
        }
      }
      if (item.current === item.full) raster(grid, xy, item.full.indices, 3)
      else {
        raster(grid, xy, item.full.indices, 1)
        raster(grid, xy, item.current.indices, 2)
      }
    }
    if (x0 < 2 || y0 < 2 || x1 > W - 2 || y1 > H - 2) throw Error('Offscreen detail during reduction')
    for (let y = Math.floor(y0) - 1; y <= Math.ceil(y1) + 1; y++) {
      for (let x = Math.floor(x0) - 1; x <= Math.ceil(x1) + 1; x++) {
        const pos = y * W + x
        const a = edge(pos, 1),
          b = edge(pos, 2)
        if (a === b) continue
        const bit = a ? 2 : 1
        let best = Infinity
        for (let r = 1; r < best && r <= W; r++) {
          for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx += Math.abs(dy) === r ? 1 : 2 * r) {
              const u = x + dx,
                v = y + dy
              if (u >= 0 && u < W && v >= 0 && v < H && edge(v * W + u, bit))
                best = Math.min(best, Math.hypot(dx, dy))
            }
        }
        if (best > errorPx) {
          errorPx = best
          worst = [x, y]
        }
      }
    }
    const openings = sameHoles(grid, Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1))
    return { errorPx, worst, openings }
  }
}
export function compareMotion(car: Car) {
  const session = rallyLod(car),
    contour = contourCheck()
  return Array.from({ length: datum.motion.frames }, (_, index) => {
    const { state, camera } = motion(index)
    const { artifact, full, level } = session.update(state, camera)
    const items = pair(full, artifact),
      cast = selection(full, items, camera)
    const rays = Array.from({ length: 45 }, (_, i) =>
      cast(((i % 9) + 0.5) / 9, (Math.floor(i / 9) + 0.5) / 5),
    )
    const { errorPx, worst, openings: holes } = contour(items, camera)
    const openings =
      holes &&
      items.every((i) => i.full === i.current || /^(Left|Right)(Front|Rear)Lug\d+s-?1$/.test(i.id))
    return {
      index,
      level,
      errorPx,
      worst,
      openings,
      matches: rays.filter((r) => r.matches).length,
      rays,
    }
  })
}

// The rays are fixed in the 16:9 camera frame. Log an occluded target as such,
// including its actual occluder. Never retarget a ray during verification.
const targets: readonly [Shot, number, number, RegExp][] = [
  ['Dgap', 0.5, 0.5, /Bonnet|Gap/],
  ['Dlamp', 0.5, 0.5, /LeftLight/],
  ['Dtire', 3 / 11, 3 / 11, /LeftFrontTire/],
  ['Dhinge', 0.5, 0.5, /LeftBodyHinge|LeftDoorPin|LeftDoorHinge/],
  ['Dseat', 0.5, 0.5, /SeatLeft/],
  ['Ddial', 5 / 11, 6 / 11, /DialSpeed/],
  ['Edriver', 0.5, 0.5, /WheelRim/],
  ['Eglass', 0.5, 0.5, /WheelRim/],
  ['Eacross', 4 / 11, 7 / 11, /SeatRight/],
  ['Edoor', 6 / 11, 0.5, /WheelRim/],
]
export function compareTargets(car: Car) {
  return targets.flatMap(([shot, u, v, target]) =>
    (shot === 'Edoor' ? [0, 32.5, 65] : [shot === 'Dhinge' || shot === 'Dseat' ? 65 : 0]).map((door) => {
      const full = car.artifact({ ...car.state, door })
      const view = camera(shot),
        cast = selection(full, pair(full, full), view)
      const panes = new Set(
        full.instances
          .filter((i) => ['glass', 'lens', 'dialGlass'].includes(i.material!))
          .map((i) => i.id),
      )
      const first = cast(u, v),
        opaque = cast(u, v, panes)
      const visible =
        shot === 'Edoor' && door === 0
          ? /LeftDoor/.test(opaque.expected ?? '')
          : target.test(opaque.expected ?? '')
      return {
        shot,
        door,
        u,
        v,
        first,
        opaque,
        visible,
        pass: visible && first.matches && opaque.matches,
      }
    }),
  )
}
