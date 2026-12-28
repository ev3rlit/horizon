// Only the pinned reference environment can load the old pickup implementation.
import {
  defaults,
  edit,
  keys,
  presets,
  type Values,
} from '../../../../../examples/procedural-modeling/pickup/parameters.ts'
import { truck } from '../../../../../examples/procedural-modeling/pickup/truck.ts'
import { receipt } from './receipt.mts'
const cases: Values[] = [
  ...presets.map((p) => p.values),
  ...keys.flatMap((k) => [edit(defaults, k, -1e5), edit(defaults, k, 1e5)]),
  ...[-1e5, 1e5].map((n) => keys.reduce<Values>((p, k) => edit(p, k, n), defaults)),
]
for (const preview of [true, false]) {
  const session = truck()
  try {
    for (const values of cases) {
      const snapshot = session.evaluate(values, preview)
      console.log(
        JSON.stringify({
          values,
          preview,
          sha256: receipt(snapshot as unknown as Parameters<typeof receipt>[0]).sha256,
        }),
      )
    }
  } finally {
    session.dispose()
  }
}
