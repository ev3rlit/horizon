import { z } from 'zod'
import * as operation from '../../operation/index.js'
import { EngineFault, type Result } from '../../result.js'

function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export const samples = {
  pairs: z.array(z.strictObject({ h: z.number(), v: z.number(), weight: z.number() })),
}
export type Pair = { h: number; v: number; weight: number }
export type Tails = {
  lo: number
  hi: number
  lowN: number
  highN: number
  low: number
  high: number
  delta: number
}

/** Expand to ordinary collection operations. The outer row binds both cut values once. */
export function tailDocument(numerator = 1, denominator = 5) {
  const tails = operation.lambda(['pairs'], ({ pairs }) => {
    const k = operation.math.floor(
      operation.math.divide(
        operation.math.multiply(operation.collection.count(pairs), numerator),
        denominator,
      ),
    )
    const low = operation.collection.limit(
      operation.collection.sortBy(pairs, operation.collection.asc('h')),
      k,
    )
    const high = operation.collection.limit(
      operation.collection.sortBy(pairs, operation.collection.desc('h')),
      k,
    )
    const cuts = operation.fields({
      lo: operation.collection.max(low, operation.field<number>('h')),
      hi: operation.collection.min(high, operation.field<number>('h')),
    })
    // Bind cut points once in an outer row, before scanning the selected cells.
    return operation.logic.choose(
      operation.compare.above(k, 0),
      operation.collection.first(
        operation.collection.map(operation.list(cuts), (limits) => {
          // k > 0 ensures both cuts exist and inclusive groups cannot be empty.
          const lo = operation.lookup(limits, 'lo') as operation.Operation<number>,
            hi = operation.lookup(limits, 'hi') as operation.Operation<number>
          const left = operation.collection.filter(
            pairs,
            operation.compare.atMost(operation.field<number>('h'), lo),
          )
          const right = operation.collection.filter(
            pairs,
            operation.compare.atLeast(operation.field<number>('h'), hi),
          )
          const mean = (rows: typeof left) =>
            operation.collection.avg(rows, operation.field<number>('v')) as operation.Operation<number>
          return operation.logic.choose(
            operation.compare.below(lo, hi),
            operation.fields({
              lo,
              hi,
              lowN: operation.collection.count(left),
              highN: operation.collection.count(right),
              low: mean(left),
              high: mean(right),
              delta: operation.math.subtract(mean(right), mean(left)),
            }),
            null,
          )
        }),
      ),
      null,
    )
  })

  const inputs = operation.inputs(samples)
  return unwrap(operation.compile(operation.invoke(tails, inputs.pairs), { inputs: samples })).document
}
export function linkDocument(document: operation.Document) {
  const plan = unwrap(operation.compile(document, { inputs: samples }))
  return (pairs: Pair[]) => unwrap(operation.execute(plan, { inputs: { pairs } }))
}
