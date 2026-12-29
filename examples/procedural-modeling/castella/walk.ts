import {
  multiplyQuaternions,
  rotate,
  type Instance,
  type Quaternion,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import { color, defineMaterial, field as f, surface } from '@everlight/rendering/material'
import type { Exhibit } from '../studio'
import { castellaMotion } from './idle'
import { bindStride, haltPhase, period, strideAt } from './stride'
import { pollZ } from './design'
import { bindBend, shoulders } from './mantle'

// In a tracking shot a stationary world point travels towards +Z. The faint
// joints in the studio floor use the same travel distance as the stance feet.
const spacing = 0.5
const seam = (axis: Vec3, shift = 0 as number | ReturnType<typeof f.extra>) =>
  f.smooth(f.waves({ direction: axis, length: spacing, shift }), 0.995, 0.9997)
const seams = f.maximum(seam([1, 0, 0]), seam([0, 0, 1], f.extra(0)))
const nearby = f.invert(f.smooth(f.absolute(f.coordinate('x')), 1.1, 3.3))
const onFloor = f.invert(f.smooth(f.absolute(f.coordinate('z')), 1.8, 4))
export const walkingFloor = defineMaterial(
  'calfFloor',
  surface.of({
    color: color.scale(color.surface(), f.subtract(1, f.multiply(0.18, seams, nearby, onFloor))),
    roughness: 0.97,
  }),
  { doubleSided: true },
)

// Braking finishes in the next four-hoof support window. The small hold
// at the end of a stride is a pose, not a reset to the standing geometry.
export function walkingClock() {
  let origin = 0,
    end = Infinity,
    brake = 0
  function read(t: number) {
    const moving = t - origin
    if (moving <= end - brake) return moving
    const left = Math.max(0, end + brake - moving)
    return end - (left * left) / (4 * brake)
  }
  return {
    read,
    toggle(t: number) {
      const elapsed = read(t)
      if (Number.isFinite(end)) {
        origin = t - elapsed
        end = Infinity
        return
      }
      end = (haltPhase + 0.5 * Math.ceil(2 * (elapsed / period - haltPhase))) * period
      brake = Math.min(0.09, (end - elapsed) / 2)
      if (brake < 1e-6) {
        end += period / 2
        brake = 0.09
      }
    },
    standing: (t: number) => t - origin >= end + brake,
  }
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const about = (row: Instance, pivot: Vec3, q: Quaternion): Instance => ({
  ...row,
  position: add(pivot, rotate(q, sub(row.position, pivot))),
  rotation: row.rotation ? multiplyQuaternions(q, row.rotation) : q,
})
const leg = /^(forelegs|hindlegs)_/
const face = /^(head|ears|ossicones|eyes|nose|forelock)_/

function followBody(rest: RenderWorld, body: Exhibit) {
  const step = bindStride(rest.meshes)
  const bend = rest.meshes.map((m) =>
    /^(barrel_|mane_)/.test(m.id) ? bindBend(m, body.dimensions.neckLength) : undefined,
  )
  const poll: Vec3 = [0, 1.675 + (body.dimensions.neckLength - 565) / 1000, pollZ]
  return (seconds: number) => {
    const pose = strideAt(seconds)
    const { body: trunk, distance } = pose
    const instances = rest.instances.map((row) => {
      if (row.id === 'floor' || leg.test(row.mesh)) return row
      const head = face.test(row.mesh)
      const local = head ? about(row, poll, trunk.head) : row
      const part = head || row.mesh.startsWith('withers_') ? about(local, shoulders, trunk.neck) : local
      return {
        ...part,
        position: add(trunk.position, rotate(trunk.rotation, part.position)),
        rotation: part.rotation ? multiplyQuaternions(trunk.rotation, part.rotation) : trunk.rotation,
      }
    })
    const surfaces = rest.surfaces.map((s) =>
      s.id === 'floor' ? { ...s, program: 'calfFloor', extra: [-(distance % spacing) / spacing] } : s,
    )
    const meshes = step(
      pose,
      rest.meshes.map((m, i) => bend[i]?.(trunk.neck) ?? m),
    )
    return { ...rest, instances, meshes, surfaces }
  }
}

// Leg skinning and the idle face/ear/tail deformations own disjoint meshes.
// Bind on a structural change, then sample the two clocks independently.
export function animateCastella(rest: RenderWorld, body: Exhibit) {
  const idle = castellaMotion(rest.meshes, body)
  const walk = rest.meshes.some((m) => m.id === 'hindlegs_hoof') ? followBody(rest, body) : undefined
  if (!idle && !walk) return
  let previous: number | undefined,
    base = rest
  return (seconds: number, travel?: number) => {
    if (previous !== travel) {
      previous = travel
      base = walk && travel !== undefined ? walk(travel) : rest
    }
    const details = idle?.(seconds)
    if (!details || details === rest.meshes) return base
    return { ...base, meshes: details.map((m, i) => (m === rest.meshes[i] ? base.meshes[i] : m)) }
  }
}
