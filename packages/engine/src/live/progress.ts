import { EngineFault, type Result } from '../result.js'
import {
  compileProgressive,
  progressive,
  partitionFor,
  type Base,
  type Binding,
  type Command,
  type Domain,
  type Part,
  type Report,
  type Run,
} from '../progressive/index.js'
import { fail, type LiveParams } from './schema.js'
import { progressCommand, progressQuery, type Start } from './progress-schema.js'

function read<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

// Only control data travels with public observations. Pending declaration handles are writer-only.
function summary(r: Report) {
  return {
    run: r.run,
    version: r.version,
    state: r.state,
    open: r.open,
    count: r.count,
    pendingCount: r.pending.length,
    ...(r.reason === undefined ? {} : { reason: r.reason }),
    ...(r.lastKey === undefined ? {} : { lastKey: r.lastKey }),
    ...(r.previewId === undefined ? {} : { previewId: r.previewId }),
  }
}

/** Attach one progress run to the lifetime and serialized write queue of an existing owner. */
export function progressHost<T extends Part, S extends Base, Job, Preview = unknown>(
  domain: Domain<T>,
  bind: (start: Start, generation: number, guard: () => void) => Binding<T, S, Job, Preview>,
  project?: (preview: Preview) => object,
) {
  let current: { writer: string; run: Run<T, Preview> } | undefined
  let last: { writer: string; report: Report } | undefined
  let guard: (() => void) | undefined
  const capabilities = {
    version: 1,
    binding: domain.id,
    input: ['open', 'finite'],
    partitions: ['sections', 'each', 'chunk', 'within', 'all'],
    commands: [
      'start',
      'append',
      'next',
      'cut',
      'end',
      'pause',
      'resume',
      'stop',
      'replan',
      ...(domain.revise ? ['revise'] : []),
    ],
    preview: !!project,
    ...(domain.maxBatch ? { maxBatch: domain.maxBatch } : {}),
  }
  function close() {
    current?.run.dispose()
    current = undefined
    last = undefined
  }
  function readReport() {
    return current?.run.read() ?? last?.report
  }
  return {
    capabilities,
    active: () => !!current,
    observe() {
      const report = readReport()
      return report && summary(report)
    },
    query(raw: unknown, writer?: string) {
      const {
        progress: { run, previewId },
      } = progressQuery.parse(raw)
      const report = readReport()
      if (!report || report.run !== run) fail('stale')
      if (previewId !== undefined) {
        if (!current || !project || previewId !== report.previewId) fail('stale')
        return { ...project(read(current.run.preview(previewId))), revision: report.revision, previewId }
      }
      if (writer !== (current ?? last)?.writer) fail('writer')
      return report
    },
    async apply(params: LiveParams, canCommit: () => void) {
      const { writer, sequence } = params.changeId
      const { run, expectedVersion, ...cmd } = progressCommand.parse(params.progress)
      if (guard) fail('busy')
      const generation = params.target.generation
      guard = canCommit
      try {
        let report: Report
        if (cmd.kind === 'start') {
          if (current) fail('busy')
          if (run !== sequence || expectedVersion !== 0) fail('stale')
          if (cmd.binding !== domain.id) fail('unsupported')
          const recipe = progressive([], partitionFor(cmd.partition, cmd.size))
          const plan = read(compileProgressive({ ...recipe, sections: cmd.sections }, domain))
          const binding = bind({ ...cmd, run, expectedVersion }, generation, () => {
            if (!guard) fail('denied')
            guard()
          })
          const opened = read(plan.open(binding, { input: cmd.input, run, generation }))
          try {
            canCommit()
          } catch (e) {
            opened.dispose()
            throw e
          }
          close()
          current = { writer, run: opened }
          report = opened.read()
        } else {
          if (!current) fail('stale')
          if (current.writer !== writer) fail('writer')
          const before = current.run.read()
          if (
            before.generation !== generation ||
            before.run !== run ||
            before.version !== expectedVersion
          )
            fail('stale')
          // The shared compiler/run validates each domain item before accepting or mutating anything.
          const message: Command<T> =
            cmd.kind === 'replan'
              ? {
                  kind: 'replan',
                  partition: partitionFor(cmd.partition, cmd.size),
                  ...(cmd.cutAfterKey ? { cutAfterKey: cmd.cutAfterKey } : {}),
                }
              : (cmd as Command<T>)
          report = read(await current.run.send(message, canCommit))
        }
        if (current && (report.state === 'done' || report.state === 'stopped')) {
          close()
          last = { writer, report }
        }
        return { changed: report.changed ?? [], progress: report }
      } finally {
        guard = undefined
      }
    },
    invalidate(reason: 'edit' | 'history') {
      current?.run.invalidate(reason)
    },
    async refresh() {
      const run = current?.run
      if (run?.read().pending.length)
        await run.refresh(() => {
          if (current?.run !== run) fail('stale')
        })
    },
    disconnect(writer: string) {
      if ((current ?? last)?.writer !== writer) return false
      close()
      return true
    },
    close,
  }
}
