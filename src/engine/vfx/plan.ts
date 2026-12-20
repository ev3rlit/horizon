import { prepareTrack } from '../animation/track.js'
import { exactTicks, maxDurationSeconds, ticks } from '../chrono/ticks.js'
import { DependencyCycle, executionOrder } from '../composition/graph.js'
import { expandParts } from '../composition/overrides.js'
import type { Seconds } from '../composition/schema.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import { measureResult, type Measure } from '../units/index.js'
import { checkRange, checkUnit } from '../units/range.js'
import { conversion } from '../units/catalog.js'
import {
  maxParticles,
  vfxSchema,
  type Layer,
  type Motion,
  type Shape,
  type Vfx,
  type VfxPart,
} from './schema.js'

export type LayerLayout = Readonly<{
  id: string
  shape: Shape
  color: string
  source: SourcePath
  offset: number
  count: number
  start: Seconds
  end: Seconds
  after: readonly string[]
}>
function invalid(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}
function measured(expr: Measure, path: SourcePath) {
  const result = measureResult(expr)
  if (!result.ok) throw new EngineFault({ ...result.error, path: [...path, ...result.error.path] })
  return result.value
}
function launch(motion: Motion, path: SourcePath) {
  if (motion.kind === 'stationary') return null
  const { speed, spread, acceleration } = motion
  const location = [...path, 'speed']
  let min: number, max: number
  if ('kind' in speed) {
    const v = measured(speed, location)
    checkUnit(v.unit, 'm/s', speed.kind === 'quantity' ? [...location, 'unit'] : location)
    min = max = v.value
  } else {
    checkUnit(speed.unit, 'm/s', [...location, 'unit'])
    checkRange(speed, location)
    min = speed.min
    max = speed.max
  }
  if (min < 0) invalid('vfx.speed', location, { min })
  const angle = [...path, 'spread']
  const value = measured(spread, angle)
  const radians = conversion(value.unit, 'rad', angle).apply(value.value)
  if (radians < 0 || radians > Math.PI)
    invalid('vfx.angle', angle, { value: value.value, unit: value.unit })
  const a = [...path, 'acceleration']
  const gravity = measured(acceleration, a)
  checkUnit(gravity.unit, 'm/s2', acceleration.kind === 'quantity' ? [...a, 'unit'] : a)
  return { min, max, halfSine: Math.sin(radians / 2), acceleration: gravity.value }
}
function curves({ appearance }: Layer, source: SourcePath) {
  function prepare(key: 'radius' | 'opacity') {
    const path = [...source, 'appearance', key]
    const curve = appearance[key]
    checkUnit(curve.unit, key === 'radius' ? 'm' : 'normalized', [...path, 'unit'])
    if (curve.mode !== 'once') invalid('vfx.loop', [...path, 'mode'])
    const result = prepareTrack(curve, path)
    if (result.bounds.min < 0) invalid('vfx.radius', path, { min: result.bounds.min })
    return result
  }
  const radius = prepare('radius'),
    opacity = prepare('opacity')
  return {
    radius: radius.sampleTick,
    opacity: opacity.sampleTick,
    duration: ticks(Math.max(radius.duration, opacity.duration)),
  }
}
export function prepareVfx(input: unknown) {
  checkTree(input)
  const ir = freeze(vfxSchema.parse(input)) as Vfx
  const { active, steps } = expandParts<VfxPart, Layer>('vfx', ir.parts, (part) => {
    switch (part.kind) {
      case 'vfx':
      case 'parallel':
        return { kind: 'group', parts: part.parts }
      case 'particles':
        return { kind: 'add', item: part }
      case 'replaceLayer':
        return { kind: 'replace', field: 'layer', item: part.layer }
      case 'removeLayer':
        return { kind: 'remove', id: part.id }
    }
  })
  let capacity = 0
  const graph = new Map<string, string[]>()
  const prepared = [...active.values()].map(({ item, source }) => {
    const { id, after, delays, motion } = item
    for (const [i, key] of after.entries())
      if (!active.has(key)) invalid('vfx.dependency', [...source, 'after', i], { id: key })
    graph.set(id, after)
    const count = motion.kind === 'stationary' ? 1 : motion.count
    const offset = capacity
    capacity += count
    if (capacity > maxParticles)
      invalid('vfx.capacity', [...source, 'motion'], { limit: maxParticles, capacity })
    let wait = 0
    for (const [i, span] of delays.entries()) {
      const delay = exactTicks(span)
      if (delay === undefined) invalid('vfx.precision', [...source, 'delays', i], { span })
      wait += delay
    }
    const { shape, color } = item.appearance
    return {
      id,
      source,
      offset,
      count,
      after,
      shape,
      color,
      wait,
      start: 0,
      end: 0,
      motion: launch(motion, [...source, 'motion']),
      ...curves(item, source),
    }
  })
  let order: string[]
  try {
    order = executionOrder(graph)
  } catch (error) {
    if (!(error instanceof DependencyCycle)) throw error
    const { cycle } = error
    const entry = active.get(cycle[0])!
    invalid('vfx.cycle', [...entry.source, 'after', entry.item.after.indexOf(cycle[1])], { cycle })
  }
  // Resolve all edges after edits. Only the clock follows the dependency
  // graph. Batch slots and drawing order always follow the original parts.
  const byId = new Map(prepared.map((p) => [p.id, p]))
  let duration = 0
  for (const id of order) {
    const p = byId.get(id)!
    for (const dep of p.after) p.start = Math.max(p.start, byId.get(dep)!.end)
    p.start += p.wait
    p.end = p.start + p.duration
    if (p.end > ticks(maxDurationSeconds))
      invalid('vfx.duration', p.source, { limit: maxDurationSeconds })
    duration = Math.max(duration, p.end)
  }
  const layers: LayerLayout[] = prepared.map(
    ({ id, source, shape, color, count, offset, after, start, end }) => ({
      id,
      source,
      shape,
      color,
      count,
      offset,
      after,
      start: (start / 1e6) as Seconds,
      end: (end / 1e6) as Seconds,
    }),
  )
  return { prepared, ir, steps, layers, capacity, order, duration: (duration / 1e6) as Seconds }
}
export type Batch = ReturnType<typeof prepareVfx>['prepared'][number]
