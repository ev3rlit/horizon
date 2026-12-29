import { checkTree, freeze } from '../declarations.js'
import { asIssue, attempt, err, issue, ok, type EngineIssue, type Result } from '../result.js'
import type {
  Base,
  Binding,
  Command,
  Domain,
  OpenOptions,
  Part,
  Receipt,
  Report,
  Run,
  Status,
} from './types.js'
import { fail, leaves, split, take, type Policy, type Unit } from './partition.js'
import { current, effective, parse, pending, update, type Queue } from './queue.js'

let serial = 0
const writing = new WeakSet<object>()
export function openRun<T extends Part, S extends Base, J, P>(
  domain: Domain<T>,
  binding: Binding<T, S, J, P>,
  options: OpenOptions,
  p: Policy,
  rows: Unit<T>[],
  row: number,
  groups: Unit<T>[][],
): Run<T, P> {
  const nonce = ++serial
  const { input, run = nonce, generation = 1 } = options
  if (
    !['open', 'finite'].includes(input) ||
    ![run, generation].every((n) => Number.isSafeInteger(n) && n > 0)
  )
    fail('input', ['open'])
  if (binding.domain !== undefined && binding.domain !== domain.id) fail('boundary', ['domain'])
  let q: Queue<T> = {
    p,
    ...(input === 'finite' ? { ready: groups, tail: [] } : split(p, rows, false, false)),
    row,
    seen: new Set(),
    open: input === 'open',
    revisions: [],
    overrides: new Map(),
    extraBytes: 0,
  }
  let disposed = false,
    busy = false,
    version = 1,
    count = 0,
    revision = binding.read().revision
  let lastKey: string | undefined, problem: EngineIssue | undefined, mode: Status | undefined
  let outcome: Report['outcome'] = 'control',
    historyAdded = 0,
    changed: readonly string[] | undefined
  let draft: { id: string; value: P } | undefined
  function state(): Status {
    return mode ?? (q.ready.length ? 'ready' : q.open ? 'waiting' : 'done')
  }
  function clear() {
    const old = draft
    draft = undefined
    if (old)
      try {
        binding.release?.(old.value)
      } catch {
        /* A release failure cannot roll back a publication. */
      }
  }
  function read(): Report {
    const status = busy ? 'pending' : state()
    const reason =
      status === 'waiting'
        ? q.section
          ? 'section'
          : q.tail.length
            ? q.p.name === 'sealed'
              ? 'cut'
              : 'chunk'
            : 'input'
        : undefined
    return freeze({
      run,
      generation,
      version,
      state: status,
      open: q.open,
      count,
      revision,
      outcome,
      historyAdded,
      ...(lastKey ? { lastKey } : {}),
      ...(changed ? { changed } : {}),
      ...(reason ? { reason } : {}),
      ...(problem ? { problem } : {}),
      ...(draft ? { previewId: draft.id } : {}),
      next: leaves(q.ready[0] ?? []).map((e) => e.key),
      pending: pending(q).map((e) => ({ key: e.key, id: e.item.id, digest: current(q, e).digest })),
    })
  }
  function baseChanged() {
    try {
      return binding.read().revision !== revision
    } catch {
      return true
    }
  }
  function stop() {
    mode = 'stopped'
    version++
    q = {
      ...q,
      open: false,
      ready: [],
      tail: [],
      seen: new Set(),
      overrides: new Map(),
      revisions: [],
      extraBytes: 0,
    }
    outcome = 'control'
    historyAdded = 0
    changed = undefined
    clear()
  }
  function invalidate(reason: 'history' | 'edit') {
    if (disposed || state() === 'stopped') return
    version++
    revision = binding.read().revision
    if (reason === 'history' && state() !== 'done' && mode !== 'uncertain') mode = 'paused'
    outcome = 'control'
    historyAdded = 0
    changed = undefined
    clear()
  }
  async function process(raw: Command<T> | null, guard?: () => void): Promise<Result<Report>> {
    if (busy || writing.has(binding)) return err(issue('progressive.busy'))
    const expected = version
    busy = true
    writing.add(binding)
    let attempting = false,
      preparing = false,
      committing = false
    let candidate: { id: string; value: P } | undefined
    let submitted: Queue<T> | undefined
    try {
      const prior = state()
      if (disposed || prior === 'stopped' || prior === 'done') fail('closed')
      if (raw !== null) checkTree(raw)
      const cmd = raw === null ? null : parse(raw)
      if (cmd?.kind === 'stop') {
        guard?.()
        stop()
        busy = false
        return ok(read())
      }
      if (prior === 'uncertain') fail('uncertain')
      if (
        (prior === 'paused' || prior === 'blocked') &&
        cmd &&
        !['resume', 'revise', 'replan'].includes(cmd.kind)
      )
        fail('paused')
      if (cmd?.kind === 'resume' && prior !== 'paused' && prior !== 'blocked') fail('input', ['resume'])
      const base = binding.read()
      function check() {
        guard?.()
        if (disposed || version !== expected || binding.read().revision !== base.revision) fail('stale')
      }
      if (base.revision !== revision && cmd?.kind !== 'resume' && cmd !== null) fail('stale')
      const next = { ...q }
      let following = mode
      let nextOutcome: Report['outcome'] = 'control',
        receipt: Receipt | undefined
      let nextProblem: EngineIssue | undefined
      let consumed = 0,
        last = lastKey
      if (cmd) {
        if (cmd.kind === 'pause') following = 'paused'
        if (cmd.kind === 'resume') following = undefined
        if ((cmd.kind === 'next' && !q.ready.length) || (cmd.kind === 'pause' && prior === 'paused')) {
          check()
          busy = false
          return ok({ ...read(), outcome: 'control', historyAdded: 0 })
        }
        if (!update(next, cmd, domain, base)) {
          check()
          busy = false
          return ok({ ...read(), outcome: 'unchanged', historyAdded: 0 })
        }
        if (cmd.kind === 'append' || cmd.kind === 'end' || cmd.kind === 'cut')
          nextOutcome = 'acceptedInput'
      }
      const group = next.ready[0]
      if (group && cmd && ['next', 'cut', 'end', 'append'].includes(cmd.kind)) {
        attempting = cmd.kind === 'next'
        const items = leaves(group)
        const batch = freeze({
          initial: items.map(({ key, item }) => ({ key, item })),
          revisions: next.revisions,
        })
        preparing = true
        const job = take(await binding.prepare(base, batch))
        preparing = false
        try {
          check()
        } catch (e) {
          binding.discard(job)
          throw e
        }
        submitted = next
        committing = true
        const result = binding.commit(job)
        committing = false
        receipt = take(result)
        consumed = items.length
        last = items.at(-1)!.key
        next.ready = next.ready.slice(1)
        next.revisions = []
        next.overrides = new Map()
        next.extraBytes = 0
        nextOutcome = receipt.kind
      } else {
        if (
          binding.preview &&
          (following !== 'paused' || cmd?.kind === 'revise') &&
          (group ? next.revisions.length || cmd?.kind === 'resume' : next.tail.length)
        ) {
          const items = effective(next, group ?? next.tail)
          const preview = await binding.preview(base, items)
          if (preview.ok) {
            candidate = {
              id: [generation, run, nonce, expected + 1, base.revision ?? 'new'].join('-'),
              value: preview.value,
            }
            if (following !== 'paused' && (!group || next.revisions.length)) nextOutcome = 'preview'
          } else {
            nextProblem = preview.error
            if (
              !domain.deferPreview?.(preview.error) ||
              cmd?.kind === 'revise' ||
              cmd?.kind === 'resume'
            )
              take(preview)
          }
        }
        check()
      }
      // No await, user code or second owner write between commit and cursor advance.
      q = next
      version++
      mode = following
      outcome = nextOutcome
      count += consumed
      lastKey = last
      revision = receipt ? receipt.revision : base.revision
      historyAdded = receipt?.historyAdded ?? 0
      changed = receipt?.changed
      problem = nextProblem
      clear()
      if (nextOutcome === 'preview') {
        draft = candidate
        candidate = undefined
      }
      busy = false
      return ok(read())
    } catch (e) {
      const error = asIssue(e, 'runtime', 'progressive.input')
      const unknown = committing || error.code === 'progressive.uncertain'
      if (
        !disposed &&
        mode !== 'uncertain' &&
        expected === version &&
        (attempting || unknown || raw === null || (error.code === 'progressive.stale' && baseChanged()))
      ) {
        if (unknown && submitted) q = submitted
        mode = unknown ? 'uncertain' : 'blocked'
        problem = error
        version++
        outcome = 'control'
        historyAdded = 0
        changed = undefined
        if (!preparing || baseChanged()) clear()
      }
      return err(error)
    } finally {
      writing.delete(binding)
      busy = false
      if (candidate)
        try {
          binding.release?.(candidate.value)
        } catch {
          /* Candidate was never published. */
        }
    }
  }
  return {
    read,
    send: (cmd, guard) => process(cmd, guard),
    refresh: (guard) => process(null, guard),
    invalidate,
    preview: (id) =>
      attempt(() => {
        if (!draft || draft.id !== id || binding.read().revision !== revision)
          fail('stale', ['previewId'])
        return draft.value
      }),
    dispose() {
      if (!disposed) {
        disposed = true
        stop()
      }
    },
  }
}
