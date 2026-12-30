/**
 * Register CPU terrain sampling on independent execution clocks without a graphics device.
 * @module
 */
import { frequency } from 'everlight-engine/composition'
import { err, issue, ok } from 'everlight-engine/result'
import type {
  ExecutionAdapter,
  ExecutionBatchSource,
  ExecutionData,
  Scope,
  Unit,
  Work,
} from 'everlight-engine/execution'
import { rasterizeField } from './evaluate'
import { fields } from './fields'
import { gridOf } from './raster'

/** An independent pair of procedural samples. The grid spacing is eight metres. */
export type TerrainExecutionConfig = Readonly<{ id: number; n: number }>

const producer = (name: string): Work => ({
  executor: 'cpu',
  inputs: {},
  outputs: { value: 'field' },
  writes: [name],
  effects: [],
})
const work = {
  hills: producer('hills'),
  rock: producer('rock'),
  combine: {
    executor: 'cpu',
    inputs: { hills: 'field', rock: 'field' },
    outputs: {},
    writes: ['combine'],
    effects: ['publish'],
  },
} satisfies Record<string, Work>

function valid(config: ExecutionData): config is TerrainExecutionConfig {
  if (
    !config ||
    typeof config !== 'object' ||
    !('id' in config) ||
    !('n' in config) ||
    Object.keys(config).length !== 2
  )
    return false
  const { id, n } = config
  return (
    typeof id === 'number' &&
    Number.isSafeInteger(id) &&
    id >= 0 &&
    id < 100 &&
    typeof n === 'number' &&
    Number.isSafeInteger(n) &&
    n >= 2 &&
    n <= 1024
  )
}
const invalid = () => err(issue('terrain.execution'))

/** Register two independent fBm fields and publish their combined height sum, minimum and maximum. */
export const terrainAdapter: ExecutionAdapter = {
  registration: { id: 'everlight.terrain', version: 1, schema: 'f32-grid/1' },
  work,
  validate(config) {
    if (!valid(config)) return invalid()
    const grid = 4 * config.n * config.n
    return ok({ workBytes: 2 * grid, replyBytes: 2 * grid + 4096 })
  },
  authorize(scope, path, work) {
    return ok(
      Object.fromEntries(work.writes.map((name) => [name, JSON.stringify([scope.id, path, name])])),
    )
  },
  compute({ work, config, inputs, seq }) {
    if (!valid(config)) return invalid()
    if (work === 'combine') {
      const { hills, rock } = inputs
      if (!(hills instanceof Float32Array && rock instanceof Float32Array)) return invalid()
      let sum = 0,
        minimum = Infinity,
        maximum = -Infinity
      for (let i = 0; i < hills.length; i++) {
        const height = 60 * hills[i] + 22 * rock[i]
        sum += height
        minimum = Math.min(minimum, height)
        maximum = Math.max(maximum, height)
      }
      return ok({ summary: [sum, minimum, maximum] })
    }
    const first = work === 'hills'
    // Each additional octave offsets its seed by 101. Keep all five in the
    // field operator's inclusive 0..1,000,000 range as the clock advances.
    const seed = (10000 * config.id + 2 * seq + (first ? 0 : 1)) % (1_000_000 - 4 * 101)
    const field = fields.fbm({ size: first ? 960 : 360, octaves: 5, seed })
    const span = 8 * (config.n - 1)
    const grid = gridOf({ size: [span, span], spacing: 8 })
    return ok({ value: rasterizeField(field, grid).data })
  },
  validateResult({ config, work }, values) {
    if (!valid(config) || Object.keys(values).length !== 1) return invalid()
    if (work === 'combine') {
      const summary = values.summary
      return Array.isArray(summary) && summary.length === 3 && summary.every(Number.isFinite)
        ? ok(undefined)
        : invalid()
    }
    return values.value instanceof Float32Array && values.value.length === config.n ** 2
      ? ok(undefined)
      : invalid()
  },
  prepare(job, result) {
    if (!result.ok) return { status: 'failed', error: result.error, retry: false }
    if (job.work === 'combine')
      return { status: 'ready', values: {}, outputs: [result.value.summary as ExecutionData] }
    return { status: 'ready', values: result.value, outputs: [] }
  },
}

/** Describe the same three CPU jobs for every independent terrain owner. Advance clock author once per second. */
export function terrainExecution(
  sessions: readonly { scope: Scope; config: TerrainExecutionConfig }[],
): ExecutionBatchSource {
  const children = Object.entries(work).map(([id, w]): Unit => ({
    kind: 'unit',
    id,
    work: id,
    clock: 'author',
    when: frequency(1),
    reads: Object.fromEntries(
      Object.keys(w.inputs).map((child) => [child, { mode: 'same', from: { child, port: 'value' } }]),
    ),
  }))
  return {
    sessions,
    adapter: terrainAdapter.registration,
    registry: { work, contracts: { field: 'value' } },
    document: {
      version: 1,
      sources: {},
      maps: {},
      root: { kind: 'group', id: 'terrain', pause: 'inherit', children, inputs: {}, outputs: {} },
    },
  }
}
