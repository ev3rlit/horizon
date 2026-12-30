// Follow-up measurement on the published F1 inputs, not a new holdout.
import { readFileSync } from 'node:fs'
const {
  selected: {
    E2: villages,
    E3: [grid, owners],
    E5: weights,
  },
} = JSON.parse(readFileSync(new URL('../05/draw.json', import.meta.url)))
const experiments = {
  E2: { width: 9, multi: 'D', inputs: { villages } },
  E3: {
    width: 4,
    multi: 'D',
    inputs: { grid, owners, limit: 4, units: grid * grid * owners, grain: 1536 },
  },
  E5: { width: 2, multi: 'B', inputs: { owners: weights.length, limit: 2, weights } },
}
export const protocol = {
  warm: 512,
  ticks: 10000,
  prelude: 86,
  window: 1000,
  orders: ['SM', 'MS', 'MS', 'SM'],
  maxAttempts: 28,
  timeoutSeconds: 600,
  experiments,
}
export function schedule(smoke = false) {
  const { orders, warm, ticks } = protocol,
    rows = []
  for (const [i, order] of orders.entries()) {
    if (smoke && i) break
    const ids = Object.keys(experiments)
    for (let j = 0; j < ids.length; j++) {
      const id = ids[(j + i) % ids.length]
      const { inputs, width, multi } = experiments[id]
      for (const runtime of (i + j) % 2 ? ['bun', 'node'] : ['node', 'bun']) {
        rows.push({
          key: 'L-' + String(rows.length + 1).padStart(3, '0'),
          runtime,
          id,
          repeat: i + 1,
          order,
          width,
          multi,
          warm: smoke ? 16 : warm,
          ticks: smoke ? 128 : ticks,
          prelude: id === 'E2' ? protocol.prelude : 0,
          settings: { ...inputs, opens: 1, rounds: smoke ? 144 : warm + ticks },
        })
      }
    }
  }
  return rows
}
