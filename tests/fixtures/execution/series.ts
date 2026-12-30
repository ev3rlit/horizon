import { frequency } from 'everlight-engine/composition'
import type {
  ExecutionAdapter,
  ExecutionBatchSource,
  ExecutionOwner,
  Unit,
  Work,
} from 'everlight-engine/execution'
import { err, issue, ok } from 'everlight-engine/result'

const bad = () => err(issue('series.shape'))

/** Two numeric series and their reduction use only the consumer-facing execution interfaces. */
export function seriesAdapter(dependent = false): ExecutionAdapter {
  const producer = (name: string, inputs: Record<string, string> = {}): Work => ({
    executor: 'cpu',
    writes: [name],
    effects: [],
    inputs,
    outputs: { samples: 'series' },
  })
  return {
    registration: { id: 'test.series', version: 1, schema: dependent ? 'dependent' : 'independent' },
    work: {
      left: producer('left'),
      right: producer('right', dependent ? { left: 'series' } : {}),
      total: {
        executor: 'cpu',
        writes: ['total'],
        effects: ['publish'],
        inputs: { left: 'series', right: 'series' },
        outputs: {},
      },
    },
    validate(config) {
      return typeof config === 'number' ? ok({ workBytes: 512, replyBytes: 128 }) : bad()
    },
    authorize(scope, _path, work) {
      return ok(Object.fromEntries(work.writes.map((name) => [name, scope.id + '.' + name])))
    },
    compute({ work, inputs, config, seq }) {
      const left = inputs.left as Float32Array
      if (work === 'total') {
        const right = inputs.right as Float32Array
        return ok({ sum: left.reduce((total, x, i) => total + x + right[i], 0) })
      }
      if (work === 'right' && config === -1) return err(issue('series.right'))
      const base = Number(config) + seq + (work === 'left' ? 0 : (left?.[0] ?? 1))
      return ok({ samples: new Float32Array([base, base + 1, base + 2]) })
    },
    validateResult({ work }, data) {
      if (Object.keys(data).length !== 1) return bad()
      if (work === 'total') return Number.isFinite(data.sum) ? ok(undefined) : bad()
      return data.samples instanceof Float32Array && data.samples.length === 3 ? ok(undefined) : bad()
    },
    prepare(job, result) {
      const { scope, attempt } = job.ticket
      if (!result.ok) return { status: 'failed', retry: false, error: result.error }
      if (job.work === 'right' && scope.id === 'retry' && attempt === 1)
        return { status: 'failed', retry: true, error: issue('series.retry') }
      if (job.work === 'total')
        return { status: 'ready', values: {}, outputs: [result.value.sum as number] }
      return {
        status: 'ready',
        values: result.value,
        outputs: [],
        ...(scope.id === 'stop' && job.work === 'left' && { stop: true }),
      }
    },
  }
}

export function seriesSource(
  sessions: readonly ExecutionOwner[],
  adapter = seriesAdapter(),
): ExecutionBatchSource {
  const children = Object.entries(adapter.work).map(([id, work]): Unit => ({
    kind: 'unit',
    work: id,
    id,
    clock: 'sample',
    when: frequency(1),
    reads: Object.fromEntries(
      Object.keys(work.inputs).map((child) => [
        child,
        { mode: 'same', from: { child, port: 'samples' } },
      ]),
    ),
  }))
  return {
    sessions,
    adapter: adapter.registration,
    registry: { work: adapter.work, contracts: { series: 'value' } },
    document: {
      version: 1,
      root: { kind: 'group', id: 'series', pause: 'inherit', inputs: {}, outputs: {}, children },
      sources: {},
      maps: {},
    },
  }
}
