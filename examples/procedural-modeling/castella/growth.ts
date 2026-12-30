import * as operation from 'everlight-engine/operation'
import { time } from 'everlight-engine/time'
import {
  axisRotation,
  multiplyQuaternions,
  rotate,
  type Instance,
  type Mesh,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import { pollZ } from './design'
import { shoulders } from './mantle'
import { matureFace } from './portrait'
import { period, strideAt } from './stride'
import { walkingClock } from './walk'

// Normalized age. Lengths are metres in the calf's reference frame before
// overall scaling. The leg spurt leads the neck and the skull changes last.
export const adult = {
  stature: 1.89,
  legExtension: 0.243,
  neckExtension: 0.418,
  neckWidth: 0.76,
  reach: 0.177,
  skull: 0.68,
  muzzle: 0.89,
  horns: 1.16,
  facialMaturity: 1,
}
const unit = (x: number) => time.clamp(x, 0, 1)
const smooth = (x: number) => x * x * (3 - 2 * x)
const ease = (x: number, a: number, b: number) => smooth(unit((x - a) / (b - a)))
export function growth(age: number, target = adult) {
  if (!Number.isFinite(age)) throw RangeError('Expected finite age')
  const ratio = (x: number, t: number) => 1 + (x - 1) * t
  return operation.pipe(
    age,
    unit,
    (t) => ({
      age: t,
      stature: ratio(target.stature, smooth(t)),
      legExtension: target.legExtension * ease(t, 0, 0.78),
    }),
    (p) => ({
      ...p,
      neckExtension: target.neckExtension * ease(p.age, 0.14, 1),
      neckWidth: ratio(target.neckWidth, ease(p.age, 0.08, 0.95)),
      reach: target.reach * ease(p.age, 0.14, 1),
    }),
    (p) => ({
      ...p,
      skull: ratio(target.skull, ease(p.age, 0.08, 0.95)),
      muzzle: ratio(target.muzzle, smooth(p.age)),
      horns: ratio(target.horns, ease(p.age, 0.35, 1)),
      facialMaturity: target.facialMaturity * ease(p.age, 0.17, 1),
    }),
  )
}
type Proportions = ReturnType<typeof growth>
export const duration = 12
const start = 1.35,
  span = 8.15
const clock = walkingClock()
clock.toggle(10.17)
const stepSpeed = strideAt(period).distance / period
function strideLength(travel: number) {
  const body = growth((travel - start) / span)
  const a = body.age
  // Exact integral of the smoothly increasing stride length. The final
  // four-foot stop occurs after the animal has reached full height.
  const extra = span * (a ** 3 - 0.5 * a ** 4) + Math.max(0, travel - start - span)
  const distance = stepSpeed * (travel + (adult.stature - 1) * extra)
  return { body, distance }
}
export function moment(seconds: number) {
  const travel = clock.read(seconds)
  const { body, distance } = strideLength(travel)
  const glance = ease(seconds, 9.93, 11.52)
  return { body, distance, travel, glance }
}

const face = /^(head|ears|ossicones|eyes|nose|forelock)_/
function growHead(row: Instance, p: Proportions, poll: Vec3, glance: number): Instance {
  const turn = multiplyQuaternions(
    axisRotation([0, 1, 0], -0.51 * glance),
    axisRotation([1, 0, 0], -0.048 * p.age - 0.054 * glance),
  )
  const q = row.rotation!
  const rotation = multiplyQuaternions(turn, q)
  const from = rotate(q, poll)
  // A single frame preserves the shared rim at the ears and horn roots.
  const to = rotate(rotation, [poll[0] * p.skull, poll[1] * p.skull, poll[2] * p.muzzle])
  const offset = [0, p.legExtension + p.neckExtension, -p.reach]
  const at = (i: number) => p.stature * (row.position[i] + from[i] + offset[i] - to[i])
  return {
    ...row,
    rotation,
    position: [at(0), at(1), at(2)],
    scale: [p.stature * p.skull, p.stature * p.skull, p.stature * p.muzzle],
  }
}

// In each supporting interval lock the entire sole to the footprint at
// mid-stance. Blend between successive footprints only while the leg swings.
function footprints(travel: number, scale: number) {
  const distance = strideLength(travel).distance
  return strideAt(travel).feet.map(({ phase, duty }) => {
    const anchor = (center: number) => {
      const ref = strideLength(center)
      const size = ref.body.stature / scale
      return {
        k: size - 1,
        dz: (distance - ref.distance - stepSpeed * (travel - center) * ref.body.stature) / scale,
      }
    }
    const t = travel + (duty / 2 - phase) * period
    const a = anchor(t),
      b = anchor(t + period),
      u = ease(phase, duty, 1)
    return { k: a.k + (b.k - a.k) * u, dz: a.dz + (b.dz - a.dz) * u }
  })
}

// Both anchors are taken from this stride, before growth. In particular,
// the upper coat fibres already carry their neck turn in the instance.
function joint(row: Instance | undefined, local: Vec3): Vec3 {
  if (!row) return local
  const [x, y, z] = row.rotation ? rotate(row.rotation, local) : local
  return [x + row.position[0], y + row.position[1], z + row.position[2]]
}

// One field for skin, down and mane. Shrink both radii around the moving
// centreline. In world axes J has columns (w,0,0), (dx,1+dy,dz), (0,0,w).
// Use J for tangents and its inverse transpose for normals in each local frame.
function stretch(
  mesh: Mesh,
  row: Instance,
  p: Proportions,
  base: Vec3,
  tip: Vec3,
  neckEnd: number,
  anchors?: ReturnType<typeof footprints>,
  rest?: Mesh,
): Mesh {
  const q = row.rotation
  const inv = q && ([-q[0], -q[1], -q[2], q[3]] as const)
  const up: Vec3 = inv ? rotate(inv, [0, 1, 0]) : [0, 1, 0]
  const z: Vec3 = inv ? rotate(inv, [0, 0, 1]) : [0, 0, 1]
  const side: Vec3 = inv ? rotate(inv, [1, 0, 0]) : [1, 0, 0]
  const positions = mesh.positions.slice(),
    normals = mesh.normals.slice(),
    tangents = mesh.tangents?.slice()
  const adjust = (
    a: Float32Array,
    i: number,
    width: number,
    dx: number,
    dy: number,
    dz: number,
    normal: boolean,
  ) => {
    const x = a[i],
      y = a[i + 1],
      h = a[i + 2]
    const dot = x * up[0] + y * up[1] + h * up[2]
    const t = normal ? 0 : dot / width
    const u = normal
      ? (dot * (width - 1 - dy) -
          (x * side[0] + y * side[1] + h * side[2]) * dx -
          (x * z[0] + y * z[1] + h * z[2]) * dz) /
        (1 + dy)
      : t * (1 + dy - width)
    const l = x + u * up[0] + t * (dx * side[0] + dz * z[0]),
      m = y + u * up[1] + t * (dx * side[1] + dz * z[1]),
      n = h + u * up[2] + t * (dx * side[2] + dz * z[2])
    const r = 1 / (Math.sqrt(l * l + m * m + n * n) || 1)
    a[i] = l * r
    a[i + 1] = m * r
    a[i + 2] = n * r
  }
  const span = neckEnd - 1.11
  const length = tip[1] - base[1]
  const taper = length * 0.48
  for (let i = 0; i < positions.length; i += 3) {
    const y =
      row.position[1] + up[0] * positions[i] + up[1] * positions[i + 1] + up[2] * positions[i + 2]
    if (anchors && rest && y < 0.55) {
      const v = rest.positions
      const foot = anchors[Number(v[i] > 0) + 2 * Number(v[i + 2] > 0)]
      const w = 1 - ease(y, 0.25, 0.55)
      const dx =
        w *
        foot.k *
        (row.position[0] +
          side[0] * positions[i] +
          side[1] * positions[i + 1] +
          side[2] * positions[i + 2])
      const dz =
        w *
        (foot.dz +
          foot.k *
            (row.position[2] + z[0] * positions[i] + z[1] * positions[i + 1] + z[2] * positions[i + 2]))
      for (let j = 0; j < 3; j++) positions[i + j] += dx * side[j] + dz * z[j]
    }
    const leg = unit((y - 0.164) / 0.496),
      neck = unit((y - 1.11) / span)
    const rise = p.legExtension * smooth(leg) + p.neckExtension * smooth(neck)
    const slope = (6 * neck * (1 - neck)) / span
    const dy = (p.legExtension * 6 * leg * (1 - leg)) / 0.496 + p.neckExtension * slope
    let forward = -p.reach * smooth(neck),
      sideways = 0
    let dz = -p.reach * slope,
      dx = 0,
      width = 1
    if (y > base[1] + 0.11 && p.neckWidth !== 1) {
      const t = unit((y - base[1] - 0.11) / taper)
      const change = (p.neckWidth - 1) * smooth(t)
      const rate = ((p.neckWidth - 1) * 6 * t * (1 - t)) / taper
      const s = (y - base[1]) / length
      // The authored profile curves slightly forward between the shoulders and poll.
      const bend = s + 0.35 * s * (1 - s)
      const gradient = (1.35 - 0.7 * s) / length
      const x =
        row.position[0] +
        side[0] * positions[i] +
        side[1] * positions[i + 1] +
        side[2] * positions[i + 2]
      const depth =
        row.position[2] + z[0] * positions[i] + z[1] * positions[i + 1] + z[2] * positions[i + 2]
      const rx = x - base[0] - (tip[0] - base[0]) * s
      const rz = depth - base[2] - (tip[2] - base[2]) * bend
      width += change
      sideways = change * rx
      forward += change * rz
      dx = rate * rx - (change * (tip[0] - base[0])) / length
      dz += rate * rz - change * (tip[2] - base[2]) * gradient
    }
    for (let j = 0; j < 3; j++) positions[i + j] += rise * up[j] + forward * z[j] + sideways * side[j]
    if (!dy && !dz && width === 1) continue
    adjust(normals, i, width, dx, dy, dz, true)
    if (tangents) adjust(tangents, (i / 3) * 4, width, dx, dy, dz, false)
  }
  return { ...mesh, positions, normals, tangents, upload: 'immediate' }
}

export function growPose(
  pose: RenderWorld,
  p: Proportions,
  neckLength = 565,
  glance = 0,
  travel?: number,
  rest?: RenderWorld,
): RenderWorld {
  if (p.age === 0 && glance === 0 && travel === undefined) return pose
  const poll: Vec3 = [0, 1.675 + (neckLength - 565) / 1000, pollZ]
  const rows = new Map(pose.instances.map((row) => [row.mesh, row]))
  const base = joint(rows.get('barrel_coat'), shoulders)
  const tip = joint(rows.get('head_honey'), poll)
  const instances = pose.instances.map((row): Instance => {
    if (row.id === 'floor') return row
    if (face.test(row.mesh)) return growHead(row, p, poll, glance)
    const [x, y, z] = row.position
    return { ...row, position: [x * p.stature, y * p.stature, z * p.stature], scale: p.stature }
  })
  const anchors = travel === undefined ? undefined : footprints(travel, p.stature)
  const meshes = pose.meshes.map((m, i) => {
    const row = rows.get(m.id)
    if (face.test(m.id)) return matureFace(m, p.facialMaturity, poll[1], p.horns)
    return !row || row.id === 'floor'
      ? m
      : stretch(
          m,
          row,
          p,
          base,
          tip,
          poll[1] - 0.13,
          anchors,
          m.id.startsWith('tail_') ? undefined : rest?.meshes[i],
        )
  })
  return { ...pose, instances, meshes }
}
