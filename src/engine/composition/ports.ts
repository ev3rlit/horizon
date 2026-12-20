import { sameData } from '../declarations.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import { checkRange, checkUnit, checkWithin } from '../units/range.js'
import { frequencyOf } from './frequency.js'
import type { Bounds, Component, PortContract, PortUse } from './schema.js'

type Cadence = Exclude<PortContract['clock'], string>
export function allowsPort(port: PortContract | undefined, direction: 'input' | 'output') {
  return !port || port.direction === 'both' || port.direction === direction
}

export function invalid(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}
export function fits(actual: Bounds, accepted: Bounds, path: SourcePath, code = 'signal.range') {
  if (actual.min < accepted.min || actual.max > accepted.max)
    invalid(code, path, {
      min: actual.min,
      max: actual.max,
      acceptedMin: accepted.min,
      acceptedMax: accepted.max,
    })
}

/** Clock names identify a cadence within the complete program, including
 * published ports that don't participate in the current set of bindings. */
export function portClocks() {
  const named = new Map<string, Cadence>()
  return (clock: PortContract['clock'], path: SourcePath) => {
    if (typeof clock === 'string') return
    const expected = named.get(clock.id)
    if (expected) {
      if (!sameData(clock, expected)) invalid('signal.clock', path, { actual: clock, expected })
    } else {
      frequencyOf(clock.trigger, [...path, 'trigger'])
      named.set(clock.id, clock)
    }
  }
}

export function checkPort(part: Component, source: SourcePath, register: ReturnType<typeof portClocks>) {
  const port = part.port
  if (!port) return
  const at = [...source, 'port']
  checkRange(port.range, [...at, 'range'])
  if (port.direction !== 'output') {
    if (
      part.kind === 'derive' ||
      (part.kind === 'data' &&
        part.schema &&
        ('computed' in part.schema || ('immutable' in part.schema && part.schema.immutable)))
    )
      invalid('signal.readOnly', [...at, 'direction'], { component: part.id })
    if (typeof port.clock === 'string') invalid('signal.clock', [...at, 'clock'], { actual: port.clock })
  }
  register(port.clock, [...at, 'clock'])
  if (part.kind === 'component') {
    if (part.bounds) fits(port.range, part.bounds, [...at, 'range'], 'signal.bounds')
    checkWithin(part.initial, port.range, [...source, 'initial'])
  }
}

/** A narrowed interval or renamed clock on a wire is not a conversion. */
export function matchPort(
  expected: PortContract,
  actual: Omit<PortContract, 'direction'>,
  path: SourcePath,
) {
  checkUnit(actual.range.unit, expected.range.unit, [...path, 'range', 'unit'])
  for (const end of ['min', 'max'] as const) {
    if (expected.range[end] !== actual.range[end])
      invalid('signal.contract', [...path, 'range', end], {
        expected: expected.range[end],
        actual: actual.range[end],
      })
  }
  if (expected.space !== actual.space)
    invalid('signal.space', [...path, 'space'], { expected: expected.space, actual: actual.space })
  if (!sameData(expected.clock, actual.clock))
    invalid('signal.clock', [...path, 'clock'], { expected: expected.clock, actual: actual.clock })
}

export function checkPortUse(
  component: string,
  use: PortUse,
  published: PortContract | undefined,
  path: SourcePath,
) {
  if (!published) invalid('signal.unpublished', path, { component })
  if (!allowsPort(published, use.direction))
    invalid('signal.direction', [...path, 'direction'], {
      component,
      published: published.direction,
      requested: use.direction,
    })
  matchPort(use, published, path)
}
