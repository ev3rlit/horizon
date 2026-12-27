/** Independent visual muscle expansion, axial force and embedded tissue displacement. @module */
import { advance, internalForces } from './elastic.js'
import { dynamics } from '@everlight/dynamics'
import { deform as surface } from '@everlight/deformation'
import { curve, type Curve } from 'everlight-engine/curves'
import {
  add,
  cellVolume,
  dot,
  mul,
  reject,
  sameSource,
  sub,
  unit,
  vector,
  type Cell,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'

type Attachment = Readonly<{ joint: string; local: Vec3 }>
type Mount = Readonly<{ origin: Attachment; insertion: Attachment }>
export type Muscle = Readonly<{
  key: string
  length: number
  sections: readonly number[]
  mount?: Mount
  fiber?: Vector
}>
export type Activation = Readonly<{ key: string; amount: number; saturation: number }>
export type Tension = Readonly<{ rest: number; stiffness: number; damping: number; maximum: number }>
export type Tissue = Readonly<{
  cells: readonly Cell[]
  rest: Vectors
  material: { density: number; modulus: number; bulk: number }
}>
export type Embedded = Readonly<{
  surface: Geometry
  body: Tissue
  locations: readonly { cell: number; weights: Vector }[]
}>
function positive(x: number) {
  if (!Number.isFinite(x) || x <= 0) reject('tissue.positive')
  return x
}
function ratio(x: number) {
  if (!(x >= 0 && x <= 1)) reject('tissue.ratio')
  return x
}
/** Describe positive rest length and section sizes for a named muscle. */
function define(key: string, length: number, sections: readonly number[]): Muscle {
  if (!key || sections.length < 1) reject('tissue.muscle')
  return { key, length: positive(length), sections: sections.map(positive) }
}
/** Connect a muscle to two distinct joint-local anchors. */
function attach(origin: Attachment, insertion: Attachment, muscle: Muscle): Muscle {
  if (!origin.joint || !insertion.joint || origin.joint === insertion.joint) reject('tissue.anchors')
  vector(origin.local)
  vector(insertion.local)
  return { ...muscle, mount: { origin, insertion } }
}
/** Assign a unit-length muscle fiber direction. */
function fiber(direction: Vector, muscle: Muscle): Muscle {
  if (Math.abs(Math.hypot(...vector(direction)) - 1) > 1e-9) reject('tissue.fiber')
  return { ...muscle, fiber: [...direction] }
}
/** Clamp neural drive to the unit interval and retain saturation. */
function activate(input: number, muscle: Muscle): Activation {
  if (!Number.isFinite(input)) reject('tissue.activation')
  const amount = Math.min(1, Math.max(0, input))
  return { key: muscle.key, amount, saturation: input - amount }
}
/** Convert activation to a positive length using a dimensionless response. */
function contract(a: Activation, response: Curve, m: Muscle) {
  if (a.key !== m.key || response.axis !== 'activation' || response.unit !== 'ratio')
    reject('tissue.activation')
  return positive(m.length * ratio(curve.sample(response, ratio(a.amount))))
}
/** Decay the previous activation exponentially using a positive time constant. */
function relax(decay: { previous: Activation; dt: number; tau: number }, m: Muscle) {
  if (decay.previous.key !== m.key) reject('tissue.activation')
  return activate(ratio(decay.previous.amount) * Math.exp(-positive(decay.dt) / positive(decay.tau)), m)
}
/** Compute the radius of a cylindrical muscle at fixed volume. */
function bulge(length: number, volume: number, muscle: Muscle) {
  positive(muscle.length)
  return Math.sqrt(positive(volume) / (Math.PI * positive(length)))
}
/** Evaluate capped tensile force from extension and extension speed. */
function tension(length: number, speed: number, law: Tension) {
  if (!Number.isFinite(speed) || !Number.isFinite(law.damping) || law.damping < 0)
    reject('tissue.velocity')
  const raw = (positive(length) - positive(law.rest)) * positive(law.stiffness) + law.damping * speed
  return Math.min(positive(law.maximum), Math.max(0, raw))
}
/** Apply equal and opposite axial forces to the two attachments. */
function force(tension: number, fiber: Vector, anchors: Mount) {
  if (!Number.isFinite(tension) || tension < 0 || anchors.origin.joint === anchors.insertion.joint)
    reject('tissue.force')
  const [x, y, z] = mul(unit(vector(fiber)), tension)
  return [
    { anchor: anchors.origin, force: dynamics.force([x, y, z]) },
    { anchor: anchors.insertion, force: dynamics.force([-x, -y, -z]) },
  ]
}
/** Define a validated elastic tendon with a positive rest length. */
function tendonSpec(rest: number, law: Omit<Tension, 'rest'>) {
  const model = { ...law, rest }
  tension(rest, 0, model)
  return model
}
/** Attach a tendon without changing existing muscle endpoints. */
function link(anchors: Mount, m: Muscle, t: Tension) {
  if (
    m.mount &&
    (m.mount.origin.joint !== anchors.origin.joint ||
      m.mount.insertion.joint !== anchors.insertion.joint)
  )
    reject('tissue.anchors')
  return { muscle: attach(anchors.origin, anchors.insertion, m), tendon: tendonSpec(t.rest, t) }
}
/** Build tissue from positively oriented tetrahedra and positive material properties. */
function body(cells: readonly Cell[], rest: Vectors, material: Tissue['material']): Tissue {
  if (!cells.length) reject('tissue.empty')
  for (const cell of cells) cellVolume(cell, rest)
  return {
    cells: cells.map((c) => [...c]),
    rest: rest.map((p) => vector(p)),
    material: {
      density: positive(material.density),
      modulus: positive(material.modulus),
      bulk: positive(material.bulk),
    },
  }
}
/** Set a positive elastic modulus. */
function elasticity(modulus: number, t: Tissue): Tissue {
  return { ...t, material: { ...t.material, modulus: positive(modulus) } }
}
/** Set a positive bulk modulus. */
function compressibility(bulk: number, t: Tissue): Tissue {
  return { ...t, material: { ...t.material, bulk: positive(bulk) } }
}
/** Separate tangential displacement from the pair normal under bounded friction. */
function slide(pairs: readonly { a: number; b: number; normal: Vector }[], friction: number, t: Tissue) {
  return pairs.map(({ a, b, normal }) => {
    if (a === b || !t.rest[a] || !t.rest[b]) reject('tissue.pair')
    const n = unit(vector(normal)),
      d = sub(t.rest[b], t.rest[a])
    return { a, b, friction: ratio(friction), normal: n, tangent: sub(d, mul(n, dot(d, n))) }
  })
}
/** Validate tetrahedral coordinates against the original surface positions. */
function bind(surface: Geometry, body: Tissue, locations: Embedded['locations']): Embedded {
  if (locations.length !== surface.positions.length) reject('tissue.count')
  const result = locations.map(({ cell, weights }, i) => {
    if (
      !body.cells[cell] ||
      vector(weights, 4).some((w) => w < 0) ||
      Math.abs(weights.reduce((s, w) => s + w, 0) - 1) > 1e-9
    )
      reject('tissue.binding', i)
    const bound = body.cells[cell].reduce((p, j, k) => add(p, mul(body.rest[j], weights[k])), [0, 0, 0])
    if (Math.hypot(...sub(bound, surface.positions[i])) > 1e-8) reject('tissue.rest', i)
    return { cell, weights: [...weights] }
  })
  return { surface, body, locations: result }
}
function check(base: Geometry, g: Geometry) {
  sameSource(base, g)
  if (base.stage !== g.stage || base.space !== g.space) reject('animation.stage')
}
/** Move embedded points by cell displacement and reject inverted cells. */
function applyTissue(state: Vectors, b: Embedded, g: Geometry) {
  check(b.surface, g)
  if (state.length !== b.body.rest.length) reject('tissue.count')
  for (const cell of b.body.cells) cellVolume(cell, state)
  const offsets = b.locations.map(({ cell, weights }) =>
    b.body.cells[cell].reduce(
      (v, i, j) => add(v, mul(sub(state[i], b.body.rest[i]), weights[j])),
      [0, 0, 0],
    ),
  )
  return surface.displace(
    { offsets, space: g.space, maximum: offsets.reduce((s, v) => Math.max(s, Math.hypot(...v)), 0) },
    g,
  )
}
/** Apply bounded visual offsets independently of axial force. */
function applyMuscle(
  a: Activation,
  b: { key: string; geometry: Geometry; offsets: Vectors; maximum: number },
  g: Geometry,
) {
  check(b.geometry, g)
  if (b.key !== a.key) reject('tissue.activation')
  return surface.displace(
    { space: g.space, offsets: b.offsets.map((v) => mul(v, ratio(a.amount))), maximum: b.maximum },
    g,
  )
}
/** Evaluate active force-length and force-velocity response plus passive stretch, capped by the force limit. */
function response(
  m: Muscle,
  activation: Activation,
  length: number,
  velocity: number,
  law: {
    optimalForce: number
    maximum: number
    shorteningSpeed: number
    passive: number
    width: number
  },
) {
  if (
    activation.key !== m.key ||
    !Number.isFinite(velocity) ||
    !Number.isFinite(law.passive) ||
    law.passive < 0
  )
    reject('tissue.response')
  const stretch = positive(length) / positive(m.length)
  const forceLength = Math.exp(-(((stretch - 1) / positive(law.width)) ** 2))
  const speed = velocity / positive(law.shorteningSpeed)
  const forceVelocity =
    speed <= 0 ? Math.max(0, (1 + speed) / (1 - 4 * speed)) : 1 + (0.5 * speed) / (1 + speed)
  const active = positive(law.optimalForce) * ratio(activation.amount) * forceLength * forceVelocity
  const passive = law.passive * Math.max(0, stretch - 1) ** 2
  if (!Number.isFinite(active + passive)) reject('tissue.response')
  const tension = Math.min(positive(law.maximum), active + passive)
  return {
    active,
    passive,
    tension,
    saturation: active + passive - tension,
    ...(m.fiber && m.mount && { forces: force(tension, m.fiber, m.mount) }),
  }
}
/** Model contraction and two-ended muscle forces. */
export const muscle = {
  response,
  define,
  attach,
  fiber,
  activate,
  contract,
  relax,
  bulge,
  tension,
  force,
}
/** Define and attach axial tendons. */
export const tendon = { define: tendonSpec, attach: link }
/** Bind surfaces to tetrahedral tissue cells. */
export const tissue = { advance, internalForces, define: body, elasticity, compressibility, slide, bind }
/** Apply visual muscle or embedded tissue displacements. */
export const deform = { muscle: applyMuscle, tissue: applyTissue }
