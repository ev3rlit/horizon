import { fail, finite, integer, reject } from '../contracts.js'
import type { MagnitudeRegistration } from '../extensions.js'
import {
  attribute,
  configured,
  enumeration,
  fields,
  id,
  number,
  optionalNumber,
  read,
} from './parameters.js'
export function reciprocal(): MagnitudeRegistration {
  const config = configured((p) => {
    fields(p, ['attribute', 'from', 'value', 'capture', 'numerator', 'minimumDenominator'])
    const minimum = optionalNumber(p, 'minimumDenominator', 0)
    if (minimum === 0) fail('InvalidParameter', 'minimumDenominator')
    return {
      attribute: id(p, 'attribute'),
      from: enumeration(p, 'from', ['Source', 'Target']),
      value: enumeration(p, 'value', ['Current', 'Base', 'Bonus'], 'Current'),
      capture: enumeration(p, 'capture', ['Snapshot', 'AtExecution'], 'Snapshot'),
      numerator: number(p, 'numerator', 1, 0),
      minimum,
    }
  })
  return {
    validate: (p) => {
      config(p)
    },
    dependencies: (p) => {
      const c = config(p)
      return { sourceAttributes: c.from === 'Source' ? [c.attribute] : [] }
    },
    capture: (p) => config(p).capture,
    calculate: (ctx) => {
      const c = config(ctx.parameters)
      if (c.from === 'Source' && !ctx.source) reject('InvalidSource')
      let denominator = read(
        attribute(c.from === 'Source' ? ctx.source : ctx.attributes, c.attribute),
        c.value,
      )
      if (c.minimum !== undefined) denominator = Math.max(denominator, c.minimum)
      if (denominator <= 0) fail('InvalidDenominator')
      return finite(c.numerator / denominator)
    },
  }
}
export function tagCount(): MagnitudeRegistration {
  const config = configured((p) => {
    fields(p, ['tag', 'from', 'counter', 'capture', 'perCount', 'add', 'maxCount'])
    const maximum = optionalNumber(p, 'maxCount', 0)
    if (maximum !== undefined) integer(maximum)
    return {
      tag: id(p, 'tag'),
      from: enumeration(p, 'from', ['Source', 'Target']),
      counter: enumeration(p, 'counter', ['Owned', 'Stack'], 'Owned'),
      capture: enumeration(p, 'capture', ['Snapshot', 'AtExecution'], 'Snapshot'),
      perCount: number(p, 'perCount', 1),
      add: number(p, 'add', 0),
      maximum,
    }
  })
  return {
    validate: (p) => {
      config(p)
    },
    capture: (p) => config(p).capture,
    dependencies: (p) => {
      const c = config(p)
      return c.from !== 'Source'
        ? {}
        : c.counter === 'Owned'
          ? { sourceTags: [c.tag] }
          : { sourceStacks: [c.tag] }
    },
    calculate: (ctx) => {
      const c = config(ctx.parameters)
      if (c.from === 'Source' && !ctx.source) reject('InvalidSource')
      const map =
        c.from === 'Source'
          ? c.counter === 'Owned'
            ? ctx.sourceTags
            : ctx.sourceStacks
          : c.counter === 'Owned'
            ? ctx.tags
            : ctx.stacks
      const count = Math.min(map[c.tag] ?? 0, c.maximum ?? Infinity)
      return finite(c.add + finite(c.perCount * count))
    },
  }
}
