// E4/E5 share the fixture's two independent producers and one publishing reduction.
import * as result from 'everlight-engine/result'
import { seriesAdapter, seriesSource } from '../../../../tests/fixtures/execution/series.ts'

const invalid = () => result.err(result.issue('policy.series'))
const uint32 = (x) => Number.isInteger(x) && x >= 0 && x <= 0xffff_ffff
const weightOf = (weight) => Number.isInteger(weight) && weight >= 1 && weight <= 24

export const adapter = {
  ...seriesAdapter(),
  registration: { id: 'policy.series', version: 1, schema: 'weighted-u32' },
  validate(config) {
    return config && uint32(config.index) && config.index < 6 && weightOf(config.weight)
      ? result.ok({ workBytes: 512, replyBytes: 128 })
      : invalid()
  },
  compute({ work, inputs, config, seq }) {
    if (work === 'total') {
      const { left, right } = inputs
      return result.ok({ left, right, sum: left + right })
    }
    // Keep all 32 bits across the value port, including when running remotely.
    let x = (2 * config.index + Number(work === 'right') + seq) >>> 0
    const steps = config.weight * 4096
    for (let i = 0; i < steps; i++) x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return result.ok({ samples: x })
  },
  validateResult({ work }, data) {
    const count = Object.keys(data).length
    const valid =
      work === 'total'
        ? count === 3 && uint32(data.left) && uint32(data.right) && data.sum === data.left + data.right
        : count === 1 && uint32(data.samples)
    return valid ? result.ok(undefined) : invalid()
  },
  prepare(job, computed) {
    if (!computed.ok) return { status: 'failed', retry: false, error: computed.error }
    if (job.work !== 'total') return { status: 'ready', values: computed.value, outputs: [] }
    const { left, right, sum } = computed.value
    return { status: 'ready', values: {}, outputs: [left, right, sum] }
  },
}

export function source(weights, generation = 1) {
  if (weights.length !== 6 || !weights.every(weightOf) || weights.reduce((a, b) => a + b, 0) !== 24)
    throw new RangeError('Expected six positive weights totalling 24')
  return seriesSource(
    weights.map((weight, index) => ({
      scope: { id: 'series' + index, generation },
      config: { index, weight },
    })),
    adapter,
  )
}

export function requests(input, seq) {
  return input.sessions.map(({ scope }) => ({
    scope,
    clock: 'sample',
    seq,
    through: seq * 1_000_000,
    inputs: [],
    cuts: {},
  }))
}

// Independent oracle. Square the affine transform twelve times for one unit of
// 4,096 updates, then apply that transform once per unit with exact integers.
function reference(seed, weight) {
  let a = 1664525n
  let b = 1013904223n
  const mod = 1n << 32n
  for (let i = 0; i < 12; i++) {
    b = ((a + 1n) * b) % mod
    a = (a * a) % mod
  }
  let x = BigInt(seed)
  for (let i = 0; i < weight; i++) x = (a * x + b) % mod
  return Number(x)
}

export function expected(weights, seq) {
  return weights.map((weight, index) => {
    const left = reference(2 * index + seq, weight)
    const right = reference(2 * index + seq + 1, weight)
    return [left, right, left + right]
  })
}
