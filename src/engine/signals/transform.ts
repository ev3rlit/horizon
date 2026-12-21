import { add, divide, multiply, maximum, minimum } from '../composition/dsl.js'
import {
  animationBlend,
  blend,
  mapRange,
  coordinates,
  sampleAt,
  sampleTrack,
} from '../composition/algebra.js'
import { prepareBlendChannel } from '../animation/blend.js'
import { animationTick, prepareTrack } from '../animation/track.js'
import { frequencyOf } from '../composition/frequency.js'
import { checkFlow, invalid, fits } from '../composition/ports.js'
import type { Expression } from '../composition/schema.js'
import { prepare, type Space } from '../field/scalar.js'
import { sameData } from '../declarations.js'
import { interpolateRange } from '../interval.js'
import type { SourcePath } from '../result.js'
import { conversion, isTemperature, type Unit } from '../units/catalog.js'
import { checkRange, checkedValue, checkUnit, type Range } from '../units/range.js'
import type { Binding } from './schema.js'

/** Infer the image of a monotone function on the reachable interval.
 * The declared input of a remap can be wider than the source. */
function image(from: Range, unit: Unit, fn: (v: number) => number, path: SourcePath): Range {
  const lo = fn(from.min),
    hi = fn(from.max)
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) invalid('math.nonFinite', path, { unit })
  const result = { unit, min: Math.min(lo, hi), max: Math.max(lo, hi) }
  // A constant field or track has a point as its image.
  // Source contracts and the two ends of a remap still need positive width.
  if (from.min === from.max) checkedValue(unit, result.min, path)
  else checkRange(result, path)
  return result
}

type Pipeline = Binding['signal']
type Read = { source: Pipeline['source']; path: SourcePath }
type Trace = { space: SourcePath; unit: SourcePath; range: SourcePath; clock: SourcePath }
function axis(
  actual: string,
  output: Range,
  trace: Trace,
  expected: Space,
  extent: { min: number; max: number },
  reject: boolean,
) {
  if (actual !== expected.id) invalid('signal.space', trace.space, { actual, expected: expected.id })
  checkUnit(output.unit, expected.unit, trace.unit)
  if (reject) fits(output, extent, trace.range)
}

type Reading = {
  value: Expression
  output: Range
  space: string
  clock: Pipeline['source']['clock']
  sampled: SourcePath | undefined
  trace: Trace
}
function walk(
  signal: Pipeline,
  path: SourcePath,
  reads: Read[],
  origins?: WeakMap<object, SourcePath>,
): Reading {
  const { source } = signal
  let value: Expression = source.ref,
    output = source.range,
    space = source.space,
    clock = source.clock
  const origin = [...path, 'source']
  reads.push({ source, path: origin })
  origins?.set(value, origin)
  const trace: Trace = {
    space: [...origin, 'space'],
    unit: [...origin, 'range', 'unit'],
    range: [...origin, 'range'],
    clock: [...origin, 'clock'],
  }
  checkRange(output, [...origin, 'range'])
  if (typeof clock !== 'string') frequencyOf(clock.trigger, [...origin, 'clock', 'trigger'])
  let sampled: SourcePath | undefined
  for (const [i, step] of signal.steps.entries()) {
    const at = [...path, 'steps', i]
    const before: Expression = value
    switch (step.kind) {
      case 'sample': {
        // Cascaded sample-and-hold needs an actual state slot, not two labels.
        if (sampled) invalid('signal.resample', at)
        frequencyOf(step.clock.trigger, [...at, 'clock', 'trigger'])
        sampled = at
        clock = step.clock
        trace.clock = [...at, 'clock']
        break
      }
      case 'animate':
      case 'blendTracks': {
        checkUnit(output.unit, 's', trace.unit)
        if (space !== 'scalar')
          invalid('signal.space', trace.space, { actual: space, expected: 'scalar' })
        for (const end of ['min', 'max'] as const) {
          if (animationTick(output[end]) !== undefined) continue
          // Only the source and remap declare explicit bounds. The image
          // of e.g. a nested track has no authored "keys.max" to select.
          const field = trace.range.at(-1)
          const atTime = field === 'range' || field === 'to' ? [...trace.range, end] : trace.range
          invalid('animation.time', atTime, { time: output[end] })
        }
        if (step.kind === 'blendTracks') {
          const driver = walk(step.driver, [...at, 'driver'], reads, origins)
          checkUnit(driver.output.unit, step.channel.driverUnit, driver.trace.unit)
          if (driver.space !== 'scalar')
            invalid('signal.space', driver.trace.space, { expected: 'scalar', actual: driver.space })
          if (!sameData(clock, driver.clock))
            invalid('signal.clock', driver.trace.clock, { expected: clock, actual: driver.clock })
          sampled ||= driver.sampled
          output = prepareBlendChannel(step.channel, [...at, 'channel']).bounds
          value = animationBlend(step.channel, value, driver.value)
          trace.range = [...at, 'channel', 'stops']
          trace.unit = [...at, 'channel', 'unit']
          break
        }
        const track = prepareTrack(step.track, [...at, 'track'])
        value = sampleTrack(track.ir, value)
        output = track.bounds
        trace.range = [...at, 'track', 'keys']
        trace.unit = [...at, 'track', 'unit']
        break
      }
      case 'clamp': {
        const { limits } = step
        checkRange(limits, [...at, 'limits'])
        checkUnit(limits.unit, output.unit, [...at, 'limits', 'unit'])
        const limit = (n: number) => Math.max(limits.min, Math.min(limits.max, n))
        value = maximum(limits.min, minimum(limits.max, value))
        output = { unit: output.unit, min: limit(output.min), max: limit(output.max) }
        trace.range = at
        break
      }
      case 'blend': {
        const other = walk(step.other, [...at, 'other'], reads, origins)
        const weight = walk(step.weight, [...at, 'weight'], reads, origins)
        checkUnit(other.output.unit, output.unit, other.trace.unit)
        checkUnit(weight.output.unit, 'normalized', weight.trace.unit)
        for (const [branch, expected] of [
          [other, space],
          [weight, 'scalar'],
        ] as const) {
          if (branch.space !== expected)
            invalid('signal.space', branch.trace.space, { actual: branch.space, expected })
          if (!sameData(clock, branch.clock))
            invalid('signal.clock', branch.trace.clock, { actual: branch.clock, expected: clock })
        }
        sampled ||= other.sampled || weight.sampled
        value = blend(value, other.value, weight.value)
        // Conservatively include both endpoints, even when two signals are
        // correlated. The compiler never infers an undocumented constraint.
        output = {
          unit: output.unit,
          min: Math.min(output.min, other.output.min),
          max: Math.max(output.max, other.output.max),
        }
        trace.range = at
        break
      }
      case 'convert': {
        const change = conversion(output.unit, step.to, [...at, 'to'])
        output = image(output, step.to, change.apply, at)
        trace.range = at
        trace.unit = [...at, 'to']
        if (change.scale !== 1) value = (change.divide ? divide : multiply)(value, change.scale)
        if (change.offset !== 0) value = add(value, change.offset)
        break
      }
      case 'remap': {
        checkRange(step.from, [...at, 'from'])
        checkRange(step.to, [...at, 'to'])
        checkUnit(step.from.unit, output.unit, [...at, 'from', 'unit'])
        fits(output, step.from, [...at, 'from'])
        output = image(output, step.to.unit, (x) => interpolateRange(x, step.from, step.to), at)
        trace.range = [...at, 'to']
        trace.unit = [...at, 'to', 'unit']
        value = mapRange(value, step.from, step.to)
        break
      }
      case 'reframe': {
        if (isTemperature(output.unit))
          invalid('unit.operation', at, { kind: step.kind, unit: output.unit })
        if (step.from !== space)
          invalid('signal.space', [...at, 'from'], { actual: step.from, expected: space })
        checkUnit(step.offset.unit, output.unit, [...at, 'offset', 'unit'])
        const offset = checkedValue(step.offset.unit, step.offset.value, [...at, 'offset', 'value'])
        output = image(output, output.unit, (x) => offset + step.direction * x, at)
        value = add(offset, multiply(step.direction, value))
        space = step.to
        trace.space = [...at, 'to']
        trace.range = at
        break
      }
      case 'lookup': {
        const z = walk(step.z, [...at, 'z'], reads, origins)
        const { lattice, bounds } = prepare(step.field, [...at, 'field'])
        const reject = step.field.edge === 'reject'
        axis(space, output, trace, lattice.space, lattice.x, reject)
        axis(z.space, z.output, z.trace, lattice.space, lattice.z, reject)
        if (!sameData(clock, z.clock))
          invalid('signal.clock', z.trace.clock, { expected: clock, actual: z.clock })
        sampled ||= z.sampled
        value = sampleAt(step.field, coordinates(lattice.space, value, z.value))
        output = bounds
        space = 'scalar'
        trace.space = at
        trace.range = [...at, 'field', 'values']
        trace.unit = [...at, 'field', 'unit']
        break
      }
    }
    if (value !== before && typeof value === 'object') origins?.set(value, at)
  }
  return { value, output, space, clock, sampled, trace }
}

export function projection(signal: Pipeline) {
  const reads: Read[] = []
  const { value, output, space, clock, sampled, trace } = walk(signal, [], reads)
  // A read cannot create a new sample-and-hold stage. Its input can
  // already be a published component updated on a discrete cadence.
  if (sampled) invalid('signal.sampleRequiresState', sampled)
  return { value, output, space, clock, reads, trace }
}

export function lower({ signal, target }: Binding, index: number) {
  const reads: Read[] = []
  const path = ['bindings', index]
  const destination = [...path, 'target']
  const origins = new WeakMap<object, SourcePath>()
  const { value, output, space, clock } = walk(signal, [...path, 'signal'], reads, origins)
  // Walk the generated value, retaining the nearest authored transform
  // until a nested operand reaches its own input or transformation.
  function sourceOf(tail: SourcePath) {
    if (tail[0] !== 'value') return destination.slice()
    let term: unknown = value
    let source = destination
    for (let i = 1; term && typeof term === 'object'; i++) {
      source = origins.get(term) ?? source
      if (i >= tail.length || !Object.hasOwn(term, tail[i])) break
      term = Reflect.get(term, tail[i])
    }
    return source.slice()
  }
  checkFlow({ range: output, space, clock }, target, destination)
  return { value, output, reads, sourceOf }
}
