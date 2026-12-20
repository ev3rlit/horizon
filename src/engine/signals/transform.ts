import { add, multiply } from '../composition/dsl.js'
import { mapRange } from '../composition/algebra.js'
import { frequencyOf } from '../composition/frequency.js'
import { invalid, fits } from '../composition/ports.js'
import type { Expression } from '../composition/schema.js'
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
  checkRange(result, path)
  return result
}

export function lower(binding: Binding, index: number) {
  const { signal, target } = binding
  const { source } = signal
  let value: Expression = source.ref,
    output = source.range,
    space = source.space,
    clock = source.clock
  const path = ['bindings', index]
  const origin = [...path, 'signal', 'source']
  const destination = [...path, 'target']
  checkRange(output, [...origin, 'range'])
  if (typeof clock !== 'string') frequencyOf(clock.trigger, [...origin, 'clock', 'trigger'])
  let sampled = false
  for (const [i, step] of signal.steps.entries()) {
    const at = [...path, 'signal', 'steps', i]
    switch (step.kind) {
      case 'sample': {
        // Cascaded sample-and-hold needs an actual state slot, not two labels.
        if (sampled) invalid('signal.resample', at)
        frequencyOf(step.clock.trigger, [...at, 'clock', 'trigger'])
        sampled = true
        clock = step.clock
        break
      }
      case 'convert': {
        const { factor, offset } = conversion(output.unit, step.to, [...at, 'to'])
        output = image(output, step.to, (x) => x * factor + offset, at)
        if (factor !== 1) value = multiply(value, factor)
        if (offset !== 0) value = add(value, offset)
        break
      }
      case 'remap': {
        checkRange(step.from, [...at, 'from'])
        checkRange(step.to, [...at, 'to'])
        checkUnit(step.from.unit, output.unit, [...at, 'from', 'unit'])
        fits(output, step.from, [...at, 'from'])
        output = image(output, step.to.unit, (x) => interpolateRange(x, step.from, step.to), at)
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
        break
      }
    }
  }
  checkRange(target.range, [...destination, 'range'])
  checkUnit(target.range.unit, output.unit, [...destination, 'range', 'unit'])
  fits(output, target.range, [...destination, 'range'])
  if (space !== target.space)
    invalid('signal.space', [...destination, 'space'], { expected: target.space, actual: space })
  frequencyOf(target.clock.trigger, [...destination, 'clock', 'trigger'])
  if (!sameData(clock, target.clock))
    invalid('signal.clock', [...destination, 'clock'], { expected: target.clock, actual: clock })
  return { value, output }
}
