import * as z from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { type EngineIssue, type SourcePath } from '../result.js'
import { eventValueSchema } from './schema.js'
import { effectChangeSchema } from './events.js'

const count = z.int().nonnegative()
const path = z.array(z.union([z.string(), count]))
export const telemetryOptionsSchema = z.strictObject({
  level: z.enum(['off', 'summary', 'detail']).default('off'),
  capacity: z.int().min(1).max(65536).default(2048),
  sampleEvery: z.int().min(1).max(1_000_000).default(1),
})
export type TelemetryOptions = z.input<typeof telemetryOptionsSchema>
export type Collection = z.output<typeof telemetryOptionsSchema>
const disabled = Object.freeze(telemetryOptionsSchema.parse({}))
export function collection(input?: TelemetryOptions) {
  if (input === undefined) return disabled
  checkTree(input)
  return Object.freeze(telemetryOptionsSchema.parse(input))
}

const data = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('stage'), parent: count.optional() }),
  z.strictObject({ kind: z.literal('input'), event: z.string(), value: eventValueSchema }),
  z.strictObject({ kind: z.literal('read'), source: z.string(), value: z.number() }),
  z.strictObject({
    kind: z.literal('compute'),
    op: z.string(),
    value: z.number(),
    left: z.number().optional(),
    right: z.number().optional(),
    args: z.array(z.number()).optional(),
  }),
  z.strictObject({
    kind: z.literal('test'),
    op: z.string(),
    accepted: z.boolean(),
    sample: z.number().optional(),
  }),
  z.strictObject({
    kind: z.literal('change'),
    target: z.string(),
    before: z.number(),
    after: z.number(),
  }),
  z.strictObject({ kind: z.literal('effect'), change: effectChangeSchema }),
  z.strictObject({ kind: z.literal('output'), name: z.string(), value: z.number() }),
  z.strictObject({ kind: z.literal('failure'), code: z.string() }),
  z.strictObject({ kind: z.literal('recover'), code: z.string() }),
  z.strictObject({ kind: z.literal('delivery'), count, failed: count, retryable: count }),
])
const record = z.strictObject({
  seq: count,
  tick: count,
  stage: count,
  unit: z.string(),
  path,
  state: z.enum(['candidate', 'committed', 'discarded', 'observed']),
  data,
})
type RecordData = z.infer<typeof data>
export type TraceEntry = z.infer<typeof record>
const origin = z.enum(['initial', 'restore', 'rollback', 'edit'])
type Origin = z.infer<typeof origin>
export const telemetryReportSchema = z.strictObject({
  kind: z.literal('game.telemetry'),
  version: z.literal(1),
  options: telemetryOptionsSchema,
  origin,
  metrics: z.strictObject({
    stages: count,
    evaluations: count,
    changes: count,
    outputs: count,
    failures: count,
    attempted: count,
    omitted: count,
  }),
  entries: z.array(record),
})
export type TelemetryReport = z.infer<typeof telemetryReportSchema>
export const causeReportSchema = z.strictObject({
  kind: z.literal('game.cause'),
  version: z.literal(1),
  target: z.string(),
  tick: count,
  value: z.number(),
  origin,
  omitted: count,
  coverage: z.enum(['disabled', 'summary', 'partial', 'recorded', 'initial']),
  entries: z.array(record),
  edges: z.array(
    z.strictObject({ from: count, to: count, kind: z.enum(['read', 'previous', 'resume']) }),
  ),
})
export type CauseReport = z.infer<typeof causeReportSchema>

function metrics() {
  return { stages: 0, evaluations: 0, changes: 0, outputs: 0, failures: 0, attempted: 0, omitted: 0 }
}
export function noTelemetry(): TelemetryReport {
  return freeze({
    kind: 'game.telemetry',
    version: 1,
    options: disabled,
    origin: 'initial',
    metrics: metrics(),
    entries: [],
  })
}

// The simulation only mutates private ring entries. Readers receive detached
// snapshots. Savepoints are sequence numbers, so a long atomic scope cannot
// pin more than the configured number of records, even if it is rolled back.
export class Recorder {
  private rows: TraceEntry[] = []
  private written = 0
  private totals = metrics()
  private origin: Origin = 'initial'
  private unit = '$initial'
  private path: SourcePath = []
  private tick = 0
  private recording = true
  private stage = 0
  private resumes = new WeakMap<object, number>()
  get currentStage() {
    return this.stage
  }
  defer(task: object) {
    this.resumes.set(task, this.stage)
  }
  parent(task: object) {
    return this.resumes.get(task)
  }
  constructor(
    readonly options: Collection,
    private readonly place: (path: SourcePath) => SourcePath = (path) => path,
  ) {
    this.recording = options.level === 'detail'
  }
  get detail() {
    return this.recording
  }
  get mark() {
    return this.totals.attempted
  }
  reset(origin: Origin) {
    this.rows = []
    this.written = 0
    this.totals = metrics()
    this.resumes = new WeakMap()
    this.origin = origin
    this.stage = 0
    this.recording = this.options.level === 'detail'
    this.enter('$' + origin)
  }
  enter(unit: string, path: SourcePath = []) {
    this.unit = unit
    this.path = path
  }
  begin(tick: number, unit: string, path?: SourcePath, parent?: number) {
    this.stage = ++this.totals.stages
    this.tick = tick
    this.recording = this.options.level === 'detail' && (this.stage - 1) % this.options.sampleEvery === 0
    this.enter(unit, path)
    const mark = this.mark
    this.note({ kind: 'stage', ...(parent !== undefined && { parent }) })
    return mark
  }
  note(item: RecordData, path = this.path, unit = this.unit, state: TraceEntry['state'] = 'candidate') {
    if (item.kind === 'change') this.totals.changes++
    if (item.kind === 'compute' || item.kind === 'read' || item.kind === 'test')
      this.totals.evaluations++
    if (item.kind === 'output') this.totals.outputs++
    if (item.kind === 'failure') this.totals.failures++
    const seq = ++this.totals.attempted
    if (!this.recording) return
    this.rows[this.written++ % this.options.capacity] = {
      seq,
      stage: this.stage,
      tick: this.tick,
      unit,
      path: this.place(path),
      state,
      data: item,
    }
  }
  problem(problem: EngineIssue) {
    this.note({ kind: 'failure', code: problem.code }, problem.path, this.unit, 'observed')
  }
  finish(mark: number, commit: boolean) {
    if (this.options.level !== 'detail') return
    const { capacity } = this.options
    for (let i = 1; i <= this.rows.length; i++) {
      const row = this.rows[(this.written - i) % capacity]
      if (row.seq <= mark) break
      if (row.state === 'candidate') row.state = commit ? 'committed' : 'discarded'
    }
  }
  report(): TelemetryReport {
    const entries = this.rows.filter(Boolean).sort((a, b) => a.seq - b.seq)
    return freeze({
      kind: 'game.telemetry',
      version: 1,
      options: this.options,
      origin: this.origin,
      metrics: { ...this.totals, omitted: this.mark - entries.length },
      entries: structuredClone(entries),
    })
  }
}

// Follow actual reads and prior values only. Other entries in the same stage
// are included as context, never inferred from an unexecuted declaration.
export function causeOf(
  report: TelemetryReport,
  target: string,
  tick: number,
  value: number,
): CauseReport {
  const {
    entries,
    origin,
    options,
    metrics: { omitted },
  } = report
  const stages = new Map<number, TraceEntry[]>()
  const latest = new Map<string, TraceEntry>()
  const sources = new Map<number, TraceEntry>()
  for (const row of entries) {
    if (row.state === 'discarded' || row.state === 'candidate') continue
    if (row.data.kind === 'stage' && row.data.parent !== undefined) {
      const parent = stages.get(row.data.parent)?.[0]
      if (parent) sources.set(row.seq, parent)
    }
    const group = stages.get(row.stage) ?? []
    group.push(row)
    stages.set(row.stage, group)
    const item = row.data
    if (item.kind !== 'change' && item.kind !== 'read') continue
    const key = item.kind === 'change' ? item.target : item.source
    const previous = latest.get(key)
    if (
      previous?.data.kind === 'change' &&
      previous.data.after === (item.kind === 'read' ? item.value : item.before)
    )
      sources.set(row.seq, previous)
    if (item.kind === 'change') latest.set(key, row)
  }
  const selected = new Set<number>()
  const edges: CauseReport['edges'] = []
  const end = latest.get(target)
  // Sampling may have skipped an intermediate writer even when its value
  // happens to match. Never bridge a gap as if it were an observed edge.
  const sampled = options.sampleEvery > 1
  if (end?.data.kind === 'change' && end.data.after === value) selected.add(end.stage)
  for (const stage of selected) {
    for (const row of stages.get(stage) ?? []) {
      const producer = sources.get(row.seq)
      if (!producer || (sampled && producer.stage !== stage && row.data.kind !== 'stage')) continue
      edges.push({
        from: producer.seq,
        to: row.seq,
        kind: row.data.kind === 'read' ? 'read' : row.data.kind === 'stage' ? 'resume' : 'previous',
      })
      selected.add(producer.stage)
    }
  }
  const coverage =
    options.level === 'off'
      ? 'disabled'
      : options.level === 'summary'
        ? 'summary'
        : omitted || origin !== 'initial'
          ? 'partial'
          : end
            ? 'recorded'
            : 'initial'
  return freeze<CauseReport>({
    kind: 'game.cause',
    version: 1,
    target,
    tick,
    value,
    origin,
    omitted,
    coverage,
    entries: entries.filter((row) => selected.has(row.stage) && row.state !== 'discarded'),
    edges,
  })
}
