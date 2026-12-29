import { freeze, sameData } from '../declarations.js'
import {
  fields,
  ensure,
  openBranch,
  different,
  version,
  type AuthoringBranch,
  type EditOptions,
  type Version,
  type Values,
} from './branch.js'
import { compareEdits } from './review.js'

/** Prepare privately. Install is synchronous, nonthrowing and invisible until the common read is published. */
export type Participant = {
  prepare(
    next: Values,
    previous: Values,
  ): {
    validate?(): string | undefined
    install(): void
    discard(): void
    notify?(): void
  }
  shared?: boolean
}
export type AuthoringOptions = EditOptions & {
  values: Values
  participants?: readonly Participant[]
  requires?: Readonly<Record<string, readonly string[]>>
  derived?: Readonly<Record<string, readonly string[]>>
  allowCycle?: (cycle: readonly string[]) => boolean
  /** Stable asset versions, births, permissions and query membership, never the advancing clock. */
  pins?: () => Values
  authorized?: () => boolean
  /** Checks return true only for verified evidence. Missing evidence cannot authorize a write. */
  checks?: Readonly<
    Record<
      string,
      (
        values: Values,
        sources: Readonly<Record<string, number>>,
        target: number,
      ) => true | string | undefined
    >
  >
  now?: () => number
  revision?: number
}
export type Review = Readonly<{
  sources: Readonly<Record<string, number>>
  source: string
  sourceRevision: number
  targetRevision: number
  baseRevision: number
  selected: readonly string[]
  writes: readonly string[]
  required: readonly string[]
  excludedConflicts: readonly string[]
  conflicts: readonly string[]
  derived: readonly string[]
  values: Values
  pins: Values
}>
export type Approval = Readonly<{ review: Review; expires: number }>
export type Publication = Readonly<{
  revision: number
  status: 'applied' | 'deferred' | 'rejected' | 'unchanged'
  reason?: string
  failedViews?: readonly number[]
}>
type History = { before: Values; after: Values; writes: readonly string[] }
type Input = { branch: AuthoringBranch; selected: readonly string[]; limit?: number }
type Plan = Input & { target: Version; source: Version; baseline: Values; keys: readonly string[] }

/** Own one atomic publication group. Give contributors only their branch handle. */
export function openAuthoring(opts: AuthoringOptions) {
  ensure(Number.isSafeInteger(opts.revision ?? 0) && (opts.revision ?? 0) >= 0, 'revision')
  const options = { ...opts },
    limit = opts.history ?? 256
  ensure(Number.isSafeInteger(limit) && limit > 0, 'history')
  const participants = [...(opts.participants ?? [])]
  const pins = () => fields(options.pins?.() ?? {})
  const now = options.now ?? Date.now
  const branches = new Map<string, AuthoringBranch>()
  const ancestors = new WeakMap<AuthoringBranch, Values>()
  const reviews = new WeakMap<Review, Plan[]>()
  const checks = Object.entries(options.checks ?? {})
  const approvals = new WeakSet<Approval>()
  const receipts = new WeakMap<Approval, Publication>()
  const history: History[] = []
  const pendingViews = new Map<number, () => void>()
  let head = version(opts.revision ?? 0, fields(opts.values)),
    busy = false,
    closed = false,
    cursor = 0
  const read = () => {
    ensure(!closed, 'closed')
    return head
  }
  const allowed = () => ensure(!closed && (!options.authorized || options.authorized()), 'denied')
  function branch(id: string) {
    ensure(id.length > 0 && !(id in Object.prototype) && !branches.has(id), 'branch')
    const b = openBranch(
      id,
      read(),
      { validate: options.validate, writable: options.writable, history: limit },
      () => branches.delete(id),
    )
    branches.set(id, b)
    ancestors.set(b, b.base.values)
    return b
  }
  function expire(b: AuthoringBranch) {
    ensure(branches.get(b.id) === b, 'lineage')
    ancestors.delete(b)
  }
  function diff(b: AuthoringBranch, limit = 128) {
    ensure(Number.isSafeInteger(limit) && limit > 0, 'limit')
    ensure(branches.get(b.id) === b, 'lineage')
    const original = ancestors.get(b)
    if (!original) return { status: 'expired' as const, rows: [], conflicts: [] }
    const source = b.read().values,
      target = read().values
    const keys = different(original, source)
    const rows = keys
      .slice(0, limit)
      .map((key) => ({ key, original: original[key], source: source[key], target: target[key] }))
    if (keys.length > limit) return { status: 'truncated' as const, rows, conflicts: [] }
    const result = compareEdits(original, source, target, keys)
    const issue = options.validate?.(result.values, target, 'edit')
    return {
      status: 'complete' as const,
      rows,
      conflicts: [...result.conflicts, ...(issue ? [issue] : [])],
    }
  }

  function integrate(inputs: readonly Input[]): Review {
    ensure(inputs.length > 0 && new Set(inputs.map((i) => i.branch)).size === inputs.length, 'sources')
    const target = read(),
      plans: Plan[] = [],
      issues = new Set<string>(),
      excluded = new Set<string>()
    let values = target.values
    const chosen = new Set<string>(),
      created = new Set<string>()
    for (const { branch: b, selected, limit: cap = 128 } of [...inputs].sort((a, b) =>
      a.branch.id < b.branch.id ? -1 : 1,
    )) {
      const baseline = ancestors.get(b)
      ensure(baseline && branches.get(b.id) === b, 'lineage')
      const source = b.read(),
        selection = [...new Set(selected)].sort()
      const changed = different(baseline, source.values)
      ensure(Number.isSafeInteger(cap) && cap > 0 && changed.length <= cap, 'truncated')
      selection.forEach((key) => chosen.add(key))
      const closure = new Set(selection),
        path = new Set<string>(),
        done = new Set<string>()
      const errors: string[] = []
      function visit(key: string) {
        ensure(
          Object.hasOwn(baseline!, key) ||
            Object.hasOwn(source.values, key) ||
            Object.hasOwn(target.values, key),
          'reference',
        )
        if (done.has(key)) return
        if (path.has(key)) {
          const cycle = [...path].slice([...path].indexOf(key))
          if (!options.allowCycle?.(cycle)) errors.push('cycle:' + cycle.join(','))
          return
        }
        path.add(key)
        for (const dep of options.requires?.[key] ?? []) {
          closure.add(dep)
          visit(dep)
        }
        path.delete(key)
        done.add(key)
      }
      for (const key of selection) visit(key)

      const result = compareEdits(baseline, source.values, values, [...closure])
      for (const key of closure) {
        if (!Object.hasOwn(baseline, key) && Object.hasOwn(source.values, key)) {
          if (created.has(key)) issues.add('creation:' + key)
          created.add(key)
        }
      }
      values = result.values
      for (const e of [...errors, ...result.conflicts]) issues.add(e)
      const outside = changed.filter((key) => !closure.has(key))
      for (const k of compareEdits(baseline, source.values, target.values, outside).conflicts)
        excluded.add(k)
      plans.push({
        branch: b,
        limit: cap,
        selected: selection,
        target,
        source,
        baseline,
        keys: [...closure],
      })
    }
    const writes = different(target.values, values)
    const rule = options.validate?.(values, target.values, 'edit')
    if (rule) issues.add(rule)
    const first = plans[0]
    const result = freeze({
      sources: Object.fromEntries(plans.map((p) => [p.branch.id, p.source.revision])),
      source: plans.map((p) => p.branch.id).join(' + '),
      baseRevision: first.branch.base.revision,
      sourceRevision: first.source.revision,
      targetRevision: target.revision,
      selected: [...chosen].sort(),
      values,
      writes,
      excludedConflicts: [...excluded].sort(),
      conflicts: [...issues].sort(),
      required: writes.filter((k) => !chosen.has(k)),
      derived: [...new Set(writes.flatMap((k) => options.derived?.[k] ?? []))].sort(),
      pins: pins(),
    })
    reviews.set(result, plans)
    return result
  }
  function review(branch: AuthoringBranch, selected: readonly string[], limit = 128) {
    return integrate([{ branch, selected, limit }])
  }
  function validate(r: Review) {
    const plans = reviews.get(r)
    ensure(
      plans &&
        plans.every(
          (p) =>
            p.target === read() &&
            p.source === p.branch.read() &&
            ancestors.get(p.branch) === p.baseline,
        ),
      'stale',
    )
    allowed()
    ensure(sameData(r, integrate(plans)), 'stale')
    const basis = { sources: r.sources, targetRevision: r.targetRevision }
    if (r.conflicts.length) return { ...basis, ok: false, stage: 'merge', reason: r.conflicts[0] }
    for (const [stage, check] of checks) {
      const result = check(r.values, r.sources, r.targetRevision)
      if (result !== true) return { ...basis, ok: false, stage, reason: result || 'missing-evidence' }
    }
    return { ...basis, ok: true }
  }
  function verify(r: Review) {
    const result = validate(r)
    if ('stage' in result)
      ensure(false, result.stage === 'merge' ? 'conflict' : result.stage + '.' + result.reason)
  }
  function approve(r: Review, include: readonly string[] = [], expires = now() + 300000): Approval {
    verify(r)
    ensure(sameData([...new Set(include)].sort(), r.required), 'dependencies')
    ensure(Number.isFinite(expires) && expires > now(), 'expired')
    const a = Object.freeze({ review: r, expires })
    approvals.add(a)
    return a
  }
  function rejected(reason: string): Publication {
    return { status: reason === 'occupied' ? 'deferred' : 'rejected', reason, revision: head.revision }
  }
  function commit(
    values: Values,
    guard: () => void,
    record: (change: History) => void,
    mode: 'edit' | 'undo' | 'redo' = 'edit',
  ): Publication {
    if (busy) return rejected('busy')
    busy = true
    const jobs: ReturnType<Participant['prepare']>[] = []
    let installing = false
    try {
      allowed()
      const before = read()
      guard()
      const reason = options.validate?.(values, before.values, mode)
      if (reason) return rejected(reason)
      const writes = different(before.values, values)
      if (options.writable && writes.some((key) => !options.writable!(key))) return rejected('denied')
      if (!writes.length) return { status: 'unchanged', revision: head.revision }
      if (participants.some((p) => p.shared === false || typeof p.prepare !== 'function'))
        return rejected('unsupported')
      for (const p of participants) jobs.push(p.prepare(values, before.values))
      allowed()
      guard()
      ensure(read() === before, 'stale')
      if (options.writable && writes.some((key) => !options.writable!(key))) return rejected('denied')
      // All user callbacks have returned. Only pure, synchronous owner checks remain.
      for (const job of jobs) {
        const issue = job.validate?.()
        if (issue) return rejected(issue)
      }
      const next = version(before.revision + 1, values)
      const entry = { before: before.values, after: values, writes }
      // No awaits, notices or fallible host work between installation and publication.
      installing = true
      for (const job of jobs) job.install()
      head = next
      record(entry)
      pendingViews.clear()
      const failedViews: number[] = []
      jobs.forEach((j, i) => {
        try {
          j.notify?.()
        } catch {
          failedViews.push(i)
          pendingViews.set(i, () => j.notify!())
        }
      })
      return freeze({
        status: 'applied' as const,
        revision: next.revision,
        ...(failedViews.length ? { failedViews } : {}),
      })
    } catch (e) {
      if (installing) {
        closed = true
        throw new Error('authoring.uncertain', { cause: e })
      }
      return rejected(e instanceof Error ? e.message : 'failed')
    } finally {
      if (!installing)
        for (const j of jobs.reverse()) {
          try {
            j.discard()
          } catch {
            closed = true
          }
        }
      busy = false
    }
  }
  // Only a currently published revision may be sent again. A subsequent head replaces pending views.
  function retryViews(revision: number) {
    allowed()
    ensure(!busy && revision === read().revision, 'stale')
    busy = true
    try {
      for (const [key, notify] of pendingViews) {
        try {
          notify()
          pendingViews.delete(key)
        } catch {
          /* keep this subscriber for another attempt */
        }
      }
      return [...pendingViews.keys()]
    } finally {
      busy = false
    }
  }
  function apply(a: Approval, guard?: () => void): Publication {
    if (closed || options.authorized?.() === false) {
      approvals.delete(a)
      return rejected('denied')
    }
    const prior = receipts.get(a)
    if (prior) return prior
    if (!approvals.has(a)) return rejected('approval')
    const r = a.review
    const plans = reviews.get(r)!
    const result = commit(
      r.values,
      () => {
        guard?.()
        verify(r)
        ensure(approvals.has(a) && now() < a.expires, 'expired')
      },
      (entry) => {
        history.splice(cursor)
        history.push(entry)
        if (history.length > limit) history.shift()
        cursor = history.length
        for (const plan of plans) {
          const updated = { ...plan.baseline }
          for (const k of plan.keys) {
            if (Object.hasOwn(plan.source.values, k)) updated[k] = plan.source.values[k]
            else delete updated[k]
          }
          ancestors.set(plan.branch, Object.freeze(updated))
        }
      },
    )
    if (result.status === 'applied' || result.status === 'unchanged') receipts.set(a, result)
    if (result.status !== 'deferred') approvals.delete(a)
    return result
  }
  function move(dir: number, guard?: () => void, expected = head.revision): Publication {
    if (expected !== head.revision) return rejected('conflict')
    const change = history[dir < 0 ? cursor - 1 : cursor]
    if (!change) return rejected('history')
    const before = dir < 0 ? change.after : change.before,
      after = dir < 0 ? change.before : change.after
    if (!sameData(head.values, before)) return rejected('conflict')
    return commit(
      after,
      () => guard?.(),
      () => {
        cursor += dir
      },
      dir < 0 ? 'undo' : 'redo',
    )
  }
  return Object.freeze({
    read,
    branch,
    diff,
    expire,
    review,
    integrate,
    validate,
    cancel: (r: Review) => reviews.delete(r),
    approve,
    apply,
    retryViews,
    revoke: (approval: Approval) => approvals.delete(approval),
    undo: (guard?: () => void, expected?: number) => move(-1, guard, expected),
    redo: (guard?: () => void, expected?: number) => move(1, guard, expected),
    close() {
      ensure(!busy, 'busy')
      closed = true
      pendingViews.clear()
      history.length = 0
      for (const b of branches.values()) b.close()
    },
  })
}
