import type { GamePlan, Simulation } from '../composition/simulation.js'
import { checkTree } from '../declarations.js'
import type { EventValue, NumericType } from '../composition/schema.js'
import { isNumeric, keyOf } from '../composition/model.js'
import { defaultFault, bindingFault, commandValue } from '../domains/parameters.js'
import { sweepSchema, type Body, type Sweep } from '../domains/schema.js'
import { sweepSphere, type Contact, type Point } from '../domains/physics.js'
import { segmentIndex } from '../domains/spatial.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { Chunk, Streaming } from './schema.js'

export type StreamHit = Contact & { chunk: string; entity: string }
type Candidate = {
  chunk: string
  index: number
  ordinal: number
  body: Body
  origin: Point
  center?: Point
}
type Bounds = { min: Point; max: Point; value: Candidate }
type Active = { run: Simulation; plan: GamePlan }

function invalid(code: string, chunk: string, path: SourcePath): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context: { chunk } }))
}

/** A moving centre may touch a shared boundary. Its ball may extend beyond it.
 * The enclosing bounds must be true even when the cell is not resident. */
export function bindBodies(chunk: Chunk, size: number, plan: GamePlan) {
  if (!chunk.bodies) return
  const ids = new Set(plan.ir.entities.map((e) => e.id))
  const fields = new Map<string, NumericType>()
  for (const id of ids)
    for (const { ref, schema } of plan.fields(id)) if (isNumeric(schema)) fields.set(keyOf(ref), schema)
  for (const [index, body] of chunk.bodies.entries()) {
    const source = ['bodies', index]
    if (!ids.has(body.entity)) invalid('domain.entity', chunk.id, [...source, 'entity'])
    body.center.forEach((component, axis) => {
      if (typeof component === 'number') return
      const path = [...source, 'center', axis]
      const type = fields.get(keyOf(component))
      if (!type) invalid('domain.reference', chunk.id, path)
      if (
        axis !== 1 &&
        (type.min === undefined || type.min < 0 || type.max === undefined || type.max > size)
      )
        invalid('stream.unbounded', chunk.id, path)
    })
  }
}

function box(chunk: Chunk, index: number, ordinal: number, body: Body, size: number): Bounds {
  const origin: Point = [chunk.x * size, 0, chunk.z * size]
  const min: [number, number, number] = [0, 0, 0],
    max: [number, number, number] = [0, 0, 0]
  const center: [number, number, number] = [0, 0, 0]
  let fixed = true
  for (const [axis, v] of body.center.entries()) {
    const path = ['chunks', index, 'bodies', ordinal, 'center', axis]
    if (typeof v === 'number') {
      if (axis !== 1 && (v < 0 || v > size)) invalid('stream.outside', chunk.id, path)
      min[axis] = max[axis] = center[axis] = origin[axis] + v
    } else {
      fixed = false
      min[axis] = axis === 1 ? -1e12 : origin[axis]
      max[axis] = axis === 1 ? 1e12 : origin[axis] + size
    }
    if (Math.abs(min[axis]) > 1e12 || Math.abs(max[axis]) > 1e12)
      invalid('stream.extent', chunk.id, path)
    min[axis] -= body.radius
    max[axis] += body.radius
  }
  return { min, max, value: { chunk: chunk.id, index, ordinal, body, origin, ...(fixed && { center }) } }
}
function resolve(item: Candidate, run: Simulation): Point {
  const read = (i: number) => {
    const v = item.body.center[i]
    return item.origin[i] + (typeof v === 'number' ? v : run.read(v))
  }
  return [read(0), read(1), read(2)]
}
function reject(code: string, path: SourcePath = [], context: Record<string, string> = {}): never {
  throw new EngineFault(
    issue(code, { kind: 'rejection', path, context: { ...context, committed: false } }),
  )
}
function point(position: Sweep['from'], field: string): Point {
  const axis = position.findIndex((v) => typeof v !== 'number')
  if (axis >= 0) reject('stream.worldPoint', [field, axis])
  return position as Point
}
function priority(a: Candidate, b: Candidate) {
  if (a.chunk !== b.chunk) return a.chunk < b.chunk
  if (a.body.entity !== b.body.entity) return a.body.entity < b.body.entity
  return a.ordinal < b.ordinal
}
type Choice = { fraction: number; item: Candidate; contact?: Contact }

export function contacts(ir: Streaming) {
  const layers = new Map<string, Bounds[]>()
  for (const [index, chunk] of ir.chunks.entries()) {
    for (const [ordinal, body] of (chunk.bodies ?? []).entries()) {
      const layer = layers.get(body.layer) ?? []
      layer.push(box(chunk, index, ordinal, body, ir.grid.size))
      layers.set(body.layer, layer)
    }
  }
  const trees = new Map([...layers].map(([layer, items]) => [layer, segmentIndex(items)]))
  return (
    active: ReadonlyMap<string, Active>,
    input: Sweep,
    dispatch: boolean,
    value?: EventValue,
  ): StreamHit | null => {
    checkTree(input)
    const op = sweepSchema.parse(input)
    const from = point(op.from, 'from'),
      to = point(op.to, 'to')
    const fault = defaultFault(op)
    if (fault) reject(fault.code, fault.path)
    const payload = commandValue(op, value)
    if (!payload.ok) throw new EngineFault(payload.error)
    let chosen: Choice | undefined
    function consider(item: Candidate, first: number) {
      if (chosen && first > chosen.fraction) return
      const state = active.get(item.chunk)
      const center = item.center ?? (state && resolve(item, state.run))
      const contact = center && sweepSphere(from, to, op.radius, center, item.body.radius)
      if (center && !contact) return
      // For a dormant dynamic body a lower bound is all we can know. It
      // blocks only a hit which could actually be preempted by that body.
      const fraction = contact?.fraction ?? first
      if (
        !chosen ||
        fraction < chosen.fraction ||
        (fraction === chosen.fraction && priority(item, chosen.item))
      ) {
        chosen = { fraction, item, contact }
      }
    }
    trees.get(op.layer)?.(from, to, op.radius, consider)
    if (!chosen) {
      if (dispatch) reject('physics.miss', [], { id: op.id })
      return null
    }
    const { item, contact } = chosen
    const chunk = item.chunk,
      entity = item.body.entity
    const state = active.get(chunk)
    if (!state || !contact)
      reject('stream.unloaded', ['chunks', item.index, 'bodies', item.ordinal], { chunk, entity })
    if (dispatch) {
      if (!state.plan.accepts(op.event, entity))
        reject('domain.event', ['event'], { chunk, entity, event: op.event })
      const binding = bindingFault(op, state.plan.fieldsFor(op.event))
      if (binding) reject(binding.code, binding.path, { chunk, entity, event: op.event })
      const result = state.run.trySend(op.event, payload.value, entity)
      if (!result.ok)
        throw new EngineFault({ ...result.error, context: { ...result.error.context, chunk, entity } })
    }
    return { chunk, entity, ...contact }
  }
}
