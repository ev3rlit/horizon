import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { set, type ContextScope } from '../context/index.js'
import { releaseOnce } from '../subscription.js'
import { invalid, metricKey, scalar } from './schema.js'
import { viewUnit } from './derived.js'
import type { MetricReader } from './index.js'

export const metricBindingsSchema = z
  .array(
    z.strictObject({
      view: metricKey,
      key: metricKey,
      empty: scalar.optional(),
    }),
  )
  .min(1)
  .max(256)
export type MetricBinding = z.input<typeof metricBindingsSchema>[number]

/** One listener per connection. A UI projection cannot feed a simulation
 * input, persist a duplicate source of truth, or silently change units. */
export function bindMetricContext(
  source: MetricReader,
  scope: ContextScope,
  bindings: readonly MetricBinding[],
) {
  checkTree(bindings)
  const fields = metricBindingsSchema.parse(bindings)
  const outputs = new Set<string>(),
    inputs = new Set<string>()
  for (const [i, { key, view }] of fields.entries()) {
    if (outputs.has(key)) invalid('duplicate', [i, 'key'], { key })
    const spec = scope.inspect(key).definition
    if (
      !('default' in spec) ||
      spec.boundary === 'tick' ||
      (spec.persistence && spec.persistence !== 'transient')
    )
      invalid('presentation', [i, 'key'], { key })
    const unit = viewUnit(source.ir, view)
    if (spec.unit !== unit || !(spec.type === 'number' || spec.type === 'json'))
      invalid('type', [i, 'key'], { key, view })
    outputs.add(key)
    inputs.add(view)
  }
  let active = true
  const stops: (() => void)[] = []
  const dispose = releaseOnce(() => {
    active = false
    for (const stop of stops) stop()
    stops.length = 0
  })
  function sync() {
    if (!active) invalid('disposed', [])
    return scope.apply(
      fields.map(({ view, key, empty }) => set(key, source.read(view) ?? empty ?? null)),
    )
  }
  try {
    stops.push(source.onClose(dispose), scope.onClose(dispose))
    stops.push(
      source.observe(({ changed }) => {
        if (active && changed.some((key) => inputs.has(key))) sync()
      }),
    )
    sync()
    return Object.freeze({ sync, dispose })
  } catch (error) {
    dispose()
    throw error
  }
}
