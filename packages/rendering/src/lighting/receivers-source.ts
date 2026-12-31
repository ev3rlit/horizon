import { z } from 'zod'
import { observation } from '../engine'
import { compile, provider, type Program } from '../representation/contract'
import { augment } from '../representation/composition'
import { query } from '../representation/session'
import { version } from '../representation/planner'
import { add, cross, dot, normalize, scaleVector, subtract } from '../scene/math'
import type { RenderWorld, Vec3 } from '../scene/types'
import type { ReceiverHit, ReceiverOptions } from './receivers'
import { receiverGeometry } from './receivers-geometry'

export const parallel = Math.cos(Math.PI / 36)
const halfAngle = Math.cos(Math.PI / 72)
const limit = 0.005
type Batch = { hits: readonly ReceiverHit[]; errorM: number }
export type Receiver = {
  hit: ReceiverHit
  point: Vec3
  face: number
  component: number
  origin: Vec3
  u: Vec3
  v: Vec3
  normal: Vec3
  side: number
  patch: string
  original?: boolean
}
function basis(n: Vec3) {
  const a = Math.abs(n[0]),
    b = Math.abs(n[1]),
    c = Math.abs(n[2])
  const axis: Vec3 = a <= b && a <= c ? [1, 0, 0] : b <= c ? [0, 1, 0] : [0, 0, 1]
  const u = normalize(subtract(axis, scaleVector(n, dot(axis, n))))
  return { u, v: cross(n, u) }
}

type Model = ReturnType<typeof receiverGeometry>['models'][number]

/** Two displaced faces can differ in opposite directions. Reserve half the
 * distance and angular budget for each end, checking the whole triangle
 * (the signed distance to a fixed plane is affine on a triangle). */
export function withinChart(model: Model, face: number, axis: Vec3, origin: Vec3, fit: number) {
  if (!(dot(model.normal(face), axis) >= halfAngle)) return false
  for (let k = 3 * face; k < 3 * face + 3; k++) {
    const delta = subtract(model.point(model.mesh.indices[k]), origin)
    if (!(Math.abs(dot(axis, delta)) <= fit * 0.5)) return false
  }
  return true
}

function originalChart(model: Model, face: number, normal: Vec3, fit: number) {
  const chart = model.original(face)
  if (!chart || dot(normal, chart.normal) < parallel) return
  const delta = dot(chart.normal, subtract(chart.origin, chart.fixed))
  const origin = Math.abs(delta) <= 1e-8 ? chart.fixed : chart.origin
  if (!withinChart(model, face, chart.normal, origin, fit)) return
  return { ...chart, origin }
}

/** Native coverage determines the winning instance. Match its original triangle, orientation
 * and material separately. Geometry pages without that correspondence cannot vote. */
function align(world: RenderWorld, { hits, errorM }: Batch) {
  const result: Receiver[] = []
  if (world.virtualGeometry) return result
  const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
  const { models } = receiverGeometry(world)
  for (const hit of hits) {
    const model = models[hit.instance]
    if (
      !model ||
      !Number.isSafeInteger(hit.instance) ||
      !hit.position.every(Number.isFinite) ||
      !hit.normal.every(Number.isFinite) ||
      Math.hypot(...hit.normal) < 1e-8 ||
      !Number.isSafeInteger(hit.tile) ||
      hit.tile < 0 ||
      !Number.isSafeInteger(hit.group) ||
      hit.group < 0 ||
      hit.group >= 4 ||
      !(Number.isSafeInteger(hit.area) && hit.area > 0 && hit.area <= 256) ||
      (hit.face !== undefined && (!Number.isSafeInteger(hit.face) || hit.face < 0)) ||
      (hit.depth !== undefined && !(Number.isFinite(hit.depth) && hit.depth > 0)) ||
      hit.covered === false ||
      hit.cut === false ||
      (hit.lag ?? 0) !== 0 ||
      !((hit.edgePx ?? 0) >= 0 && (hit.edgePx ?? 0) <= 0.5) ||
      !((hit.errorM ?? 0) >= 0 && (hit.errorM ?? 0) <= errorM)
    )
      continue
    const { instance, mesh } = model
    const surface = surfaces.get(instance.surface)
    if (
      !surface ||
      (surface.baseColor?.[3] ?? 1) < 1 ||
      (surface.alphaCutoff ?? 0) > 0 ||
      (hit.material !== undefined && hit.material !== instance.surface)
    )
      continue
    const n = normalize(hit.normal)
    const fit = errorM - (hit.errorM ?? 0)
    const match = model.cast(hit.position, n, -fit, fit, hit.face)
    if (!match) continue
    const { face } = match
    const point = add(hit.position, scaleVector(n, match.distance))
    const gn = model.normal(face)
    const cosine = dot(n, gn)
    if (Math.abs(cosine) < parallel) continue
    const side = cosine < 0 ? -1 : 1
    // Keep the exact chart whenever the source map is missing, the side
    // differs, a bevel is too steep or the displaced triangle leaves the slab.
    const parent = originalChart(model, face, scaleVector(n, side), fit)
    const normal = scaleVector(parent?.normal ?? gn, side)
    const component = model.component(face)
    const fixed = parent?.fixed ?? model.point(component)
    const a = model.point(mesh.indices[3 * face])
    const drift = dot(subtract(a, fixed), normal)
    // Planar components use their fixed vertex. On a folded or curved component split the
    // chart at a plane break and use an original corner, never the sampled pixel, as origin.
    const origin =
      parent?.origin ?? (Math.abs(drift) <= limit ? add(fixed, scaleVector(normal, drift)) : a)
    const patch = JSON.stringify([
      instance.id,
      parent ? ['original', parent.id] : mesh.id,
      instance.surface,
      surface.program,
      fixed,
      origin,
      normal,
      side,
    ])
    result.push({
      hit,
      point,
      face,
      component,
      origin,
      normal,
      side,
      patch,
      ...basis(normal),
      ...(parent && { original: true }),
    })
  }
  return result
}

const fields = {
  geometry: { provides: ['mesh', 'material'] },
  samples: { provides: ['coverage', 'normal'] },
}
const requires = ['surfaceHit', 'face', 'material', 'coverage', 'normal']
let program: Program | undefined
/** One vectorised query over the immutable native draw cut. The original mesh stays resident
 * with the renderer. Neither copying a million triangles into an observation nor touching
 * a display stream is necessary. */
export function receiverProgram() {
  return (program ??= compile(
    {
      version: 1,
      subject: 'lighting',
      offers: [{ id: 'aligned', use: 'mesh.receivers@1', from: ['geometry', 'samples'], options: {} }],
      demands: [{ id: 'anchor', requires, maxLagTicks: 0, max: { errorM: limit } }],
    },
    fields,
    {
      'mesh.receivers@1': provider(
        z.strictObject({}),
        (_, inputs) =>
          augment(
            inputs[1],
            {
              provides: ['surfaceHit', 'face', 'material'],
              bounds: { errorM: { proof: 'bound', value: limit } },
            },
            ['surfaceHit', 'face', 'material'],
          ),
        (_, inputs) => align(inputs[0] as RenderWorld, inputs[1] as Batch),
      ),
    },
  ))
}

type Source = Pick<RenderWorld, 'instances' | 'meshes' | 'surfaces'>
const bound = new WeakMap<observation.Observation, Source>()

/** Attach the exact resident arrays once. A display page number is not a world revision.
 * A new material table, source mesh or placement requires a fresh display decision. */
export function bindReceiverSource(read: observation.Observation, world: RenderWorld) {
  const descriptor = read.values.geometry as { world?: string } | undefined
  if (!observation.valid(read) || descriptor?.world !== world.id || bound.has(read)) return false
  const { instances, meshes, surfaces } = world
  bound.set(read, { instances, meshes, surfaces })
  return true
}

export function observeReceivers(
  world: RenderWorld,
  hits: readonly ReceiverHit[],
  options: ReceiverOptions,
): Receiver[] {
  if (!hits.length || hits.length > 1024 || !(options.maxErrorM >= 0 && options.maxErrorM <= limit))
    return []
  // The display owner holds the pin while this synchronous, non-advancing query evaluates.
  function select(read: observation.Observation): Receiver[] {
    if (
      !observation.valid(read) ||
      read.quality !== 'exact' ||
      !Object.keys(fields).every((k) => read.permittedFields.includes(k))
    )
      return []
    const geometry = read.values.geometry as { world?: string; revision?: number } | undefined
    if (
      geometry?.world !== world.id ||
      (geometry.revision !== undefined && geometry.revision !== world.revision)
    )
      return []
    if (
      (options.scope !== undefined && options.scope !== read.scope) ||
      (options.tick !== undefined && options.tick !== read.at) ||
      (options.generation !== undefined && options.generation !== read.generation) ||
      (options.origin !== undefined && options.origin !== read.originRevision) ||
      (options.frame !== undefined && options.frame !== read.frameOfReference)
    )
      return []
    const sources = { geometry: world, samples: { hits, errorM: options.maxErrorM } }
    const selection = query(
      receiverProgram(),
      read,
      [
        {
          id: 'gi',
          demand: 'anchor',
          routes: [{ offer: 'aligned', version: options.version ?? version(read) }],
        },
      ],
      { deviceBytes: 0, automatic: false, searchLimit: 256 },
      {
        valid: observation.valid,
        resolve: (_, field) => sources[field as keyof typeof sources],
      },
    )
    if (!selection.decision.current || !selection.valid()) return []
    return selection.value('gi') as Receiver[]
  }
  if (options.read) {
    const source = bound.get(options.read)
    if (
      source?.instances !== world.instances ||
      source.meshes !== world.meshes ||
      source.surfaces !== world.surfaces
    )
      return []
    return select(options.read)
  }
  const at = options.tick ?? 0
  const scope = options.scope ?? world.id
  const generation = options.generation ?? 1
  const own = options.grant
    ? undefined
    : observation.authorize({
        id: 'lighting',
        scope,
        generation,
        fields: Object.keys(fields),
        span: [at, at + 1],
      })
  const pin = observation.pin(
    {
      source: 'live',
      scope,
      generation,
      revision: world.revision,
      at,
      committedThrough: at,
      producerClock: 'simulation',
      originRevision: options.origin ?? 0,
      frameOfReference: options.frame ?? 'metres',
      fields: Object.keys(fields),
      values: {
        geometry: { world: world.id, revision: world.revision },
        samples: { count: hits.length },
      },
    },
    options.grant ?? own!,
  )
  try {
    if (!pin.ok) return []
    return select(pin.value)
  } finally {
    if (pin.ok) pin.value.release()
    own?.revoke()
  }
}
