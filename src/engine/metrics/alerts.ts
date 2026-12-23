import { z } from 'zod'
import { compileQuery } from '../composition/aggregate-query.js'
import { crossesAbove } from '../composition/aggregation.js'
import { all, op, read } from '../composition/record-language.js'
import { freeze } from '../declarations.js'
import { invalid, interval, metricKey, metricTick, scalar, type MetricIR } from './schema.js'
import type { Baselines, MetricValues } from './query.js'

export const alertEventSchema = z.strictObject({
  id: metricKey,
  tick: metricTick,
  generation: z.int().nonnegative(),
  sequence: z.int().positive(),
  value: scalar,
})
export type MetricEvent = Readonly<z.output<typeof alertEventSchema>>
export type Fired = Map<string, MetricEvent>

// Compare settled values once per delivery using the same predicates as record rules.
export function linkAlerts(ir: MetricIR) {
  const ids = new Set<string>()
  const rules = ir.alerts.map(({ id, view, when, threshold, once, cooldown }, i) => {
    const path = ['alerts', i]
    if (ids.has(id)) invalid('duplicate', [...path, 'id'], { id }, 'compile')
    ids.add(id)
    if (![...ir.views, ...ir.derived].some((v) => v.id === view))
      invalid('view', [...path, 'view'], { view }, 'compile')
    const before = read('input.before'),
      after = read('input.after')
    const query = compileQuery({
      value:
        when === 'above'
          ? crossesAbove(before, after, threshold)
          : all(op('lt', before, threshold), op('lte', threshold, after)),
    })
    return { id, view, once, cooldown: interval(cooldown, [...path, 'cooldown']), query }
  })
  return function transition(
    tick: number,
    previous: MetricValues,
    values: MetricValues,
    old: Baselines,
    next: Baselines,
    fired: Fired,
  ) {
    const events: MetricEvent[] = []
    const history = new Map(fired)
    for (const rule of rules) {
      const { id, view, once, cooldown, query } = rule
      const generation = next.get(view)?.generation ?? 0
      const reset = generation !== (old.get(view)?.generation ?? 0)
      if (reset) history.delete(id)
      const last = history.get(id)
      if (last && (once || tick - last.tick < cooldown)) continue
      const before = reset ? 0 : previous[view],
        after = values[view]
      if (before === null || after === null || before === after || !query.read({ before, after }))
        continue
      const sequence = (last?.sequence ?? 0) + 1
      if (!Number.isSafeInteger(sequence)) invalid('overflow', ['alerts', id])
      const event = freeze({ id, tick, generation, sequence, value: after })
      events.push(event)
      history.set(id, event)
    }
    return { history, events }
  }
}
