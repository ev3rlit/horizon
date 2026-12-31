import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { ok, type Result } from '../result.js'
import { valid } from '../device/catalog.js'
import * as execution from '../execution/bundle.js'
import { captureState, restoreState } from './checkpoint.js'
import { evaluate, initial, type Runtime } from './evaluate.js'
import { compile, failure, valueChannel, type Plan, type Document } from './plan.js'
import type {
  ActionEvent,
  Cause,
  Bindings,
  Control,
  Entry,
  Raw,
  Injection,
  Options,
  Session,
  Source,
  Trace,
  Recording,
  Receipt,
  Command,
} from './types.js'
const nat = (n: number) => Number.isSafeInteger(n) && n >= 0
const own = (obj: object, k: string) => Object.hasOwn(obj, k)
type Sample = Extract<Entry, { kind: 'sample' }>
type Data = {
  runtime: Runtime
  queue: Entry[]
  through: number
  revision: number
  ordinal: number
  recent: Sample[]
  seen: Record<string, { epoch: number; sequence: number; atUs: number }>
  detached: Record<string, number>
  revoked: string[]
  // Mandatory consumers own the body until ack, independently of observer retention.
  outstanding: Sample[]
  events: ActionEvent[]
  undo: Document[]
  redo: Document[]
  record: Recording
}
const rank = (item: Entry) =>
  ['revoke', 'disconnect', 'gap', 'pause', 'block', 'bindings', 'sample'].indexOf(item.kind)
function compare(a: Entry, b: Entry) {
  return (
    a.atUs - b.atUs ||
    rank(a) - rank(b) ||
    (a.kind === 'sample' && b.kind === 'sample' ? a.ordinal - b.ordinal : 0)
  )
}
export function allowedBindings(values: Bindings) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return false
  try {
    checkTree(values)
    return Object.entries(values).every(
      ([name, p]) =>
        id.safeParse(name).success &&
        nat(p.revision) &&
        (p.authorized === undefined || typeof p.authorized === 'boolean') &&
        (p.generation === undefined || nat(p.generation)),
    )
  } catch {
    return false
  }
}
function detached(values: Bindings) {
  return Object.fromEntries(
    Object.entries(values).map(([n, p]) => [
      n,
      p.authorized === false
        ? {
            revision: p.revision,
            authorized: false,
            ...(p.generation === undefined ? {} : { generation: p.generation }),
          }
        : structuredClone(p),
    ]),
  )
}
/** Open an isolated, explicit-clock interpreter. No device or world is required. */
export function open(plan: Plan, options: Options = {}): Result<Session> {
  return create(plan, options)
}
function create(plan: Plan, options: Options, saved?: Data): Result<Session> {
  const {
    scope = 'A',
    player = 'p1',
    generation = 1,
    slot = 1,
    seed = 17,
    capacity = 4096,
    retention = 4096,
    traceLimit = 1024,
  } = options
  if (
    !id.safeParse(scope).success ||
    !id.safeParse(player).success ||
    ![generation, slot, capacity, retention, traceLimit].every((n) => nat(n) && n > 0) ||
    !nat(seed) ||
    !allowedBindings(options.bindings ?? {})
  )
    return failure('scope')
  const bindings = detached(options.bindings ?? {})
  const d: Data = saved ?? {
    runtime: initial(bindings),
    queue: [],
    through: -1,
    revision: 1,
    ordinal: 0,
    recent: [],
    seen: {},
    detached: {},
    revoked: [],
    outstanding: [],
    events: [],
    undo: [],
    redo: [],
    record: {
      version: 1,
      document: plan.document,
      scope,
      generation,
      player,
      slot,
      seed,
      bindings,
      complete: !!options.record,
      commands: [],
      events: [],
      throughUs: -1,
    },
  }
  const s = d.runtime
  const plans = [plan]
  const gapKey = (source: string, epoch: number) => JSON.stringify([source, epoch])
  const pendingGaps = new Set(
    d.queue.flatMap((q) => (q.kind === 'gap' ? [gapKey(q.sourceId, q.sourceEpoch)] : [])),
  )
  // A restored reader may request a smaller observation window.
  if (saved) {
    // Older checkpoints kept only ordinals. Recover them before trimming the observation rings.
    const outstanding: Sample[] = []
    for (const entry of d.outstanding as (Sample | number)[]) {
      if (typeof entry !== 'number') {
        outstanding.push(entry)
        continue
      }
      const matches = (q: Command): q is Sample => q.kind === 'sample' && q.ordinal === entry
      const body = d.queue.find(matches) ?? d.recent.find(matches) ?? d.record.commands.find(matches)
      if (!body) return failure('incomplete')
      outstanding.push(body)
    }
    d.outstanding = outstanding
    d.events = d.events.sort((a, b) => a.sequence - b.sequence).slice(-retention)
    for (const event of d.events) freeze(event)
    d.recent = d.recent.sort((a, b) => a.ordinal - b.ordinal).slice(-retention)
  }
  let eventHead = 0,
    recentHead = 0
  let closed = false,
    busy = false,
    ordered = false
  const traces: Trace[] = []
  const stamp = () => options.clock?.() ?? performance.now()
  const at = () => Math.max(d.through, 0)
  const current: ActionEvent[] = []
  const acceptedAt = new Map<number, number>()
  let collecting: number | undefined
  function log(t: Omit<Trace, 'cut' | 'revision'>) {
    if (!options.trace) return
    if ((Math.imul(s.cut, 2654435761) >>> 0) / 4294967296 >= (options.sampleRate ?? 1)) return
    traces.push({ ...t, cut: s.cut, revision: d.revision })
    if (traces.length > traceLimit) traces.shift()
  }
  function record(cmd: Command) {
    if (options.record) d.record.commands.push(cmd)
  }
  function send(e: ActionEvent) {
    if (collecting !== undefined && e.phase === 'triggered') {
      engine.count('latency.source_to_action', Math.max(0, stamp() - collecting))
      engine.count('latency.samples')
    }
    const event = freeze(e)
    if (d.events.length < retention) d.events.push(event)
    else {
      d.events[eventHead] = event
      eventHead = (eventHead + 1) % retention
    }
    current.push(event)
    if (options.record) d.record.events.push(event)
  }
  let engine = evaluate(s, options, plan, d.revision, send, log)
  if (!saved) engine.resolve(0)
  function enqueue(e: Entry) {
    if (d.queue.length && compare(d.queue.at(-1)!, e) > 0) ordered = false
    d.queue.push(e)
    record(e)
  }
  let hasInjections =
    !!saved &&
    (Object.values(s.held).some((h) => h.injected) ||
      Object.values(s.memories).some((m) => m.injected || m.partners?.some((p) => p.injected)) ||
      d.queue.some((e) => e.kind === 'sample' && e.injected))
  const can = (data: Source & ({ channel: string } | { actionId: string })) => {
    try {
      return (
        options.authorize?.({
          sourceId: data.sourceId,
          sourceEpoch: data.sourceEpoch,
          sequence: data.sequence,
          atUs: data.atUs,
          scope,
          player,
          generation,
          ...('channel' in data
            ? { kind: 'raw', channel: data.channel }
            : { kind: 'semantic', actionId: data.actionId }),
        }) === true
      )
    } catch {
      return false
    }
  }
  const permitted = (cause: Cause, atUs: number, actionId?: string) => {
    const { sourceId, sourceEpoch, sequence } = cause
    const source = { sourceId, sourceEpoch, sequence, atUs }
    return actionId === undefined
      ? can({ ...source, channel: cause.channel! })
      : can({ ...source, actionId })
  }
  if (saved) {
    if (
      d.record.slot !== slot ||
      d.outstanding.length > capacity ||
      (Object.keys(s.bindings).length && !options.bindings)
    )
      return failure('scope')
    const assigned = (channel: string) => !options.channels || options.channels.includes(channel)
    for (const e of d.queue) {
      if (e.kind !== 'sample') continue
      if ('channel' in e.data && !assigned(e.data.channel)) return failure('scope')
      if (e.injected && !can(e.data)) return failure('forbidden')
    }
    for (const { cause, injected } of Object.values(s.held)) {
      const channel = cause.channel!
      if (!assigned(channel)) return failure('scope')
      if (injected && !permitted(cause, at())) return failure('forbidden')
    }
    for (const m of Object.values(s.memories)) {
      if (m.channel && !assigned(m.channel)) return failure('scope')
      if (
        (m.injected && !permitted(m.cause, at(), m.channel ? undefined : m.action)) ||
        m.partners?.some((p) => p.injected && !permitted(p, at()))
      )
        return failure('forbidden')
    }
    if (!options.record) d.record.complete = false
  }
  function reject(code: string, data?: Raw | Injection) {
    engine.count('events.rejected')
    log({
      kind: 'reject',
      atUs: at(),
      reason: 'input.' + code,
      ...(data ? { sourceId: data.sourceId } : {}),
    })
    return failure(code)
  }
  function accept(data: Raw | Injection, injected: boolean): Result<Receipt> {
    if (closed || busy) return failure(closed ? 'closed' : 'busy')
    engine.count('events.received')
    try {
      checkTree(data)
    } catch {
      return reject('schema')
    }
    if (
      !data ||
      typeof data !== 'object' ||
      !id.safeParse(data.sourceId).success ||
      !nat(data.atUs) ||
      !nat(data.sequence) ||
      !data.sequence ||
      !nat(data.sourceEpoch) ||
      !data.sourceEpoch
    )
      return reject('schema')
    const { sourceId, sourceEpoch, sequence, atUs } = data
    const raw = 'channel' in data
    if (
      Object.keys(data).some(
        (k) =>
          ![
            'sourceId',
            'sourceEpoch',
            'sequence',
            'atUs',
            'value',
            'scope',
            'player',
            'generation',
            ...(raw ? ['channel', 'repeat', 'initial'] : ['actionId']),
          ].includes(k),
      )
    )
      return reject('schema')
    if (
      raw &&
      (typeof data.channel !== 'string' ||
        (data.repeat !== undefined && typeof data.repeat !== 'boolean') ||
        (data.initial !== undefined && typeof data.initial !== 'boolean'))
    )
      return reject('schema')
    const key = '#' + sourceId
    if (
      (data.scope !== undefined && data.scope !== scope) ||
      (data.player !== undefined && data.player !== player)
    )
      return reject('scope')
    if (
      (data.generation !== undefined && data.generation !== generation) ||
      sourceEpoch <= (d.detached[key] ?? 0)
    )
      return reject('generation')
    if (d.revoked.includes(sourceId) || (injected && !can(data))) return reject('forbidden')
    if (s.paused) return reject('paused')
    if ('channel' in data) {
      const ch = own(plan.catalog, data.channel) ? plan.catalog[data.channel] : undefined
      if (!ch || ch.direction === 'output' || ch.sensitive) return reject('channel')
      if (options.channels && !options.channels.includes(data.channel)) return reject('scope')
      if (!valid(ch, data.value)) return reject('type')
    } else {
      const action = plan.document.actions.find((a) => a.id === data.actionId)
      if (!injected || !action || action.type === 'string' || !valid(valueChannel(action), data.value))
        return reject('type')
    }
    const last = d.seen[key]
    if (last && sourceEpoch < last.epoch) return reject('generation')
    if (last?.epoch === sourceEpoch && sequence <= last.sequence) {
      const matches = (e: Sample) =>
        e.data.sourceId === sourceId &&
        e.data.sourceEpoch === sourceEpoch &&
        e.data.sequence === sequence
      const old = d.recent.find(matches) ?? d.outstanding.find(matches)
      if (!old) return reject('expired')
      if (!sameData(old.data, data) || old.injected !== injected) return reject('conflict')
      engine.count('events.duplicate')
      return ok({ status: 'duplicate', ordinal: old.ordinal })
    }
    if (last?.epoch === sourceEpoch && atUs < last.atUs) return reject('order')
    function gap(t: number) {
      const k = gapKey(sourceId, sourceEpoch)
      if (!pendingGaps.has(k)) {
        pendingGaps.add(k)
        enqueue({ kind: 'gap', atUs: t, sourceId, sourceEpoch })
      }
    }
    if (atUs <= d.through) {
      if (last?.epoch === sourceEpoch) gap(at())
      return reject('late')
    }
    if (pendingGaps.has(gapKey(sourceId, sourceEpoch))) return reject('gap')
    if (
      !options.channels &&
      ((last?.epoch === sourceEpoch && sequence !== last.sequence + 1) ||
        (last?.epoch !== sourceEpoch && sequence !== 1))
    ) {
      gap(atUs)
      return reject('gap')
    }
    if (d.outstanding.length >= capacity) {
      gap(atUs)
      return reject('capacity')
    }
    if (last && sourceEpoch > last.epoch)
      enqueue({ kind: 'disconnect', sourceId, sourceEpoch: last.epoch, atUs })
    const entry: Sample = {
      kind: 'sample',
      atUs,
      data: freeze(structuredClone(data)),
      injected,
      ordinal: ++d.ordinal,
    }
    if (d.recent.length < retention) d.recent.push(entry)
    else {
      d.recent[recentHead] = entry
      recentHead = (recentHead + 1) % retention
    }
    d.seen[key] = { epoch: sourceEpoch, sequence, atUs }
    if (injected) hasInjections = true
    d.outstanding.push(entry)
    acceptedAt.set(entry.ordinal, stamp())
    enqueue(entry)
    engine.count('events.buffered')
    return ok({ status: 'accepted', ordinal: entry.ordinal })
  }
  function controls(e: Control, t: number) {
    switch (e.kind) {
      case 'bindings': {
        const dirty = new Set<string>(),
          reset = new Set<string>()
        const next = detached(e.values)
        for (const [name, p] of Object.entries(next)) {
          const prev = own(s.bindings, name) ? s.bindings[name] : undefined
          if (!sameData(p, prev)) {
            if (!prev || p.authorized !== prev.authorized || p.generation !== prev.generation)
              for (const [key, reads] of Object.entries(s.reads))
                if (reads.includes(name)) reset.add(key)
            dirty.add(name)
          }
        }
        s.bindings = { ...s.bindings, ...next }
        engine.resolve(t, dirty, reset)
        engine.invalidate(t, 'context')
        break
      }
      case 'pause':
        s.paused = e.paused
        if (e.paused) {
          engine.cancel(() => true, t, 'pause')
          s.held = {}
          s.suppressed = {}
        }
        break
      case 'block':
        s.blocked = e.channels
        engine.invalidate(t, 'block')
        break
      case 'revoke':
        if (!d.revoked.includes(e.sourceId)) d.revoked.push(e.sourceId)
        engine.cancel(
          (m) => m.source === e.sourceId || !!m.partners?.some((p) => p.sourceId === e.sourceId),
          t,
          'revoke',
        )
        for (const [key, held] of Object.entries(s.held))
          if (held.cause.sourceId === e.sourceId) {
            delete s.held[key]
            delete s.suppressed[key]
          }
        break
      case 'gap':
      case 'disconnect': {
        if (e.kind === 'gap') pendingGaps.delete(gapKey(e.sourceId, e.sourceEpoch))
        const key = '#' + e.sourceId
        d.detached[key] = Math.max(d.detached[key] ?? 0, e.sourceEpoch)
        engine.cancel(
          (m) =>
            (m.source === e.sourceId && m.epoch <= e.sourceEpoch) ||
            !!m.partners?.some((p) => p.sourceId === e.sourceId && p.sourceEpoch <= e.sourceEpoch),
          t,
          e.kind,
        )
        for (const [key, item] of Object.entries(s.held))
          if (item.cause.sourceId === e.sourceId && item.cause.sourceEpoch <= e.sourceEpoch) {
            delete s.held[key]
            delete s.suppressed[key]
          }
        break
      }
    }
    log({ kind: 'control', reason: e.kind, atUs: t })
  }
  function control(change: Control, atUs: number): Result<void> {
    if (closed || busy || !nat(atUs) || atUs < d.through)
      return failure(closed ? 'closed' : busy ? 'busy' : 'late')
    const entry = { ...change, atUs }
    if (d.through === atUs) {
      record(entry)
      s.cut++
      controls(change, atUs)
    } else enqueue(entry)
    return ok(undefined)
  }
  function install(next: Plan) {
    const time = at()
    const replaced = new Set(
      plan.document.actions
        .filter((previous) => !next.document.actions.some((action) => sameData(action, previous)))
        .map((action) => action.id),
    )
    const retained = new Map(next.rules.map((r) => [r.key, r]))
    const recalculate = new Set<string>()
    const incompatible = new Set(
      plan.rules
        .filter((r) => {
          const candidate = retained.get(r.key)
          if (!candidate || !sameData(r.action, candidate.action)) return true
          if (sameData(r.mapping, candidate.mapping)) return false
          const { transform, weight, ...before } = r.mapping
          const { transform: nextTransform, weight: nextWeight, ...after } = candidate.mapping
          if (!before.trigger && !transform?.time && !nextTransform?.time && sameData(before, after)) {
            recalculate.add(r.key)
            return false
          }
          return true
        })
        .map((r) => r.key),
    )
    engine.cancel((m) => incompatible.has(m.rule) || replaced.has(m.action), time, 'edit')
    for (const name of replaced) delete s.actions[name]
    const reset = new Set<string>()
    for (const name of Object.keys(s.decisions))
      if (!own(next.conditions, name)) {
        delete s.decisions[name]
        delete s.reads[name]
      } else if (!sameData(plan.conditions[name]?.source, next.conditions[name]?.source)) reset.add(name)
    plan = next
    d.revision++
    s.cut++
    engine = evaluate(s, options, plan, d.revision, send, log)
    engine.resolve(time, undefined, reset)
    engine.invalidate(time, 'edit')
    engine.refresh(recalculate, time)
    record({ kind: 'edit', document: next.document, atUs: time })
  }
  function change(
    doc: unknown,
    base: number,
    preview: boolean,
    mode: 'edit' | 'undo' | 'redo',
  ): Result<Plan> {
    if (closed || busy || base !== d.revision)
      return failure(closed ? 'closed' : busy ? 'busy' : 'stale')
    // Only compare history we own. External documents always cross schema validation.
    const cached = mode === 'edit' ? undefined : plans.find((p) => sameData(doc, p.document))
    const result = cached ? ok(cached) : compile(doc, plan.catalog, plan)
    if (!result.ok || preview) return result
    busy = true
    try {
      try {
        if (options.migrate && !options.migrate(plan, result.value)) return failure('migration')
      } catch {
        return failure('migration')
      }
      if (mode === 'undo') d.undo.pop()
      else d.undo.push(plan.document)
      if (mode === 'undo') d.redo.push(plan.document)
      if (mode === 'redo') d.redo.pop()
      if (mode === 'edit') d.redo = []
      if (cached) engine.count('plan.cache.hits')
      else {
        plans.push(result.value)
        if (plans.length > 8) plans.shift()
      }
      install(result.value)
      return result
    } finally {
      busy = false
    }
  }
  const session: Session = {
    scope,
    generation,
    player,
    get revision() {
      return d.revision
    },
    get plan() {
      return plan
    },
    get throughUs() {
      return d.through
    },
    submit: (raw) =>
      raw && typeof raw === 'object' && 'channel' in raw ? accept(raw, false) : failure('schema'),
    inject: (data) =>
      data && typeof data === 'object' && 'actionId' in data && !('channel' in data)
        ? accept(data, true)
        : failure('schema'),
    injectRaw: (raw) =>
      raw && typeof raw === 'object' && 'channel' in raw ? accept(raw, true) : failure('schema'),
    disconnect: (sourceId, sourceEpoch, t) => control({ kind: 'disconnect', sourceId, sourceEpoch }, t),
    gap(sourceId, sourceEpoch, t) {
      if (!id.safeParse(sourceId).success || !nat(sourceEpoch) || !sourceEpoch) return failure('schema')
      const result = control({ kind: 'gap', sourceId, sourceEpoch }, t)
      if (result.ok && t > d.through) pendingGaps.add(gapKey(sourceId, sourceEpoch))
      return result
    },
    setPaused: (paused, t) => control({ kind: 'pause', paused }, t),
    revoke: (sourceId, t) => control({ kind: 'revoke', sourceId }, t),
    block: (channels, t) => control({ kind: 'block', channels: [...channels] }, t),
    commit(values, time = at()) {
      if (!allowedBindings(values)) return failure('schema')
      for (const [name, p] of Object.entries(values)) {
        const old = own(s.bindings, name) ? s.bindings[name] : undefined
        if (old && (p.revision < old.revision || (p.revision === old.revision && !sameData(old, p))))
          return failure('stale')
      }
      if (time < d.through || !nat(time) || closed || busy) return failure('late')
      if (time > d.through && d.queue.some((e) => e.atUs < time)) {
        const earlier = session.advance(time - 1)
        if (!earlier.ok) return earlier
      }
      const entry: Entry = { kind: 'bindings', values: detached(values), atUs: time }
      if (time === d.through || time === at()) {
        record(entry)
        s.cut++
        controls(entry, time)
      } else {
        enqueue(entry)
        const r = session.advance(time)
        if (!r.ok) return r
      }
      return ok(session.contexts())
    },
    contexts: () => ({ ...s.decisions }),
    state: (name) => (own(s.actions, name) ? structuredClone(s.actions[name]) : undefined),
    read(after = 0) {
      if (!nat(after) || after > s.sequence) return failure('cursor')
      const first = s.sequence - d.events.length + 1
      if (after < first - 1) return failure('cursorGap', [], { first: after + 1, last: first - 1 })
      const events: ActionEvent[] = []
      for (let i = after; i < s.sequence; i++)
        events.push(d.events[(eventHead + i - first + 1) % retention]!)
      return ok(events)
    },
    ack(ordinal) {
      if (closed || busy) return failure(closed ? 'closed' : 'busy')
      if (
        !nat(ordinal) ||
        ordinal > d.ordinal ||
        d.queue.some((e) => e.kind === 'sample' && e.ordinal <= ordinal)
      )
        return failure('cursor')
      d.outstanding = d.outstanding.filter((e) => e.ordinal > ordinal)
      record({ kind: 'ack', ordinal, atUs: at() })
      return ok(undefined)
    },
    advance(throughUs) {
      if (closed || busy || !nat(throughUs) || throughUs < d.through)
        return failure(closed ? 'closed' : busy ? 'busy' : 'clock')
      busy = true
      const start = stamp(),
        done = new Set<number>()
      const denied: NonNullable<Extract<Command, { kind: 'advance' }>['denied']> = []
      function note({ sourceId, sourceEpoch, sequence }: Cause, t: number) {
        if (options.record) denied.push({ sourceId, sourceEpoch, sequence, atUs: t })
      }
      function recheck(t: number, idle = false) {
        if (!hasInjections) return
        const seen = new Map<string, boolean>()
        engine.recheck(
          t,
          (cause, actionId) => {
            const key = JSON.stringify([cause.sourceId, cause.sourceEpoch, cause.sequence])
            if (seen.has(key)) return seen.get(key)!
            const lost = !permitted(cause, t, actionId)
            seen.set(key, lost)
            if (lost) note(cause, t)
            return lost
          },
          idle
            ? () => {
                s.cut++
              }
            : undefined,
        )
      }
      try {
        if (!ordered) d.queue.sort(compare)
        ordered = true
        let pos = 0,
          last = -1
        while (true) {
          const t = Math.min(d.queue[pos]?.atUs ?? Infinity, engine.nextDue())
          if (t > throughUs) break
          s.cut++
          last = t
          recheck(t)
          while (d.queue[pos]?.atUs === t && d.queue[pos]!.kind !== 'sample')
            controls(d.queue[pos++]! as Control, t)
          engine.due(t, false)
          while (d.queue[pos]?.atUs === t) {
            const entry = d.queue[pos++]! as Sample
            const data = entry.data
            done.add(entry.ordinal)
            collecting = acceptedAt.get(entry.ordinal)
            acceptedAt.delete(entry.ordinal)
            let reason = ''
            if (s.paused) reason = 'paused'
            else if (data.sourceEpoch <= (d.detached['#' + data.sourceId] ?? 0)) reason = 'generation'
            else if (d.revoked.includes(data.sourceId)) reason = 'forbidden'
            else if (entry.injected && !can(data)) {
              reason = 'forbidden'
              note(data, t)
              engine.recheck(
                t,
                (cause, actionId) =>
                  cause.sourceId === data.sourceId &&
                  cause.sourceEpoch === data.sourceEpoch &&
                  ('channel' in data ? cause.channel === data.channel : actionId === data.actionId),
              )
            } else if (!engine.sample(entry)) reason = 'blocked'
            if (reason)
              log({ kind: 'invalidated', atUs: t, ordinal: entry.ordinal, reason: 'input.' + reason })
            else engine.count('events.processed')
            collecting = undefined
            engine.due(t, false)
          }
          engine.due(t, true)
        }
        // An idle clock advance is also a grant boundary, including held actions without timers.
        if (last !== throughUs) recheck(throughUs, true)
        d.queue.splice(0, pos)
        if (!options.requireAck) d.outstanding = d.outstanding.filter((e) => !done.has(e.ordinal))
        d.through = throughUs
        record({ kind: 'advance', atUs: throughUs, ...(denied.length ? { denied } : {}) })
        d.record.throughUs = throughUs
        engine.count('evaluation.duration', stamp() - start)
        return ok({ events: current.splice(0), processed: done.size })
      } finally {
        busy = false
      }
    },
    diagnostics() {
      const due = engine.nextDue()
      return {
        queued: d.queue.filter((e) => e.kind === 'sample').length,
        outstanding: d.outstanding.length,
        cut: s.cut,
        nextDue: Number.isFinite(due) ? due : null,
        paused: s.paused,
      }
    },
    edit: (doc, base, preview = false) => change(doc, base, preview, 'edit'),
    undo: (base) => change(d.undo.at(-1), base, false, 'undo'),
    redo: (base) => change(d.redo.at(-1), base, false, 'redo'),
    metrics() {
      const result: Record<string, number> = {
        ...s.stats,
        'input.queue.depth': session.diagnostics().queued,
      }
      if (!result['input.latency.samples']) delete result['input.latency.source_to_action']
      return result
    },
    trace: () => structuredClone(traces),
    recording: () => structuredClone(d.record),
    snapshot() {
      if (closed || busy) return failure('closed')
      return execution.capture(
        {
          scope,
          plan: JSON.stringify(plan.document),
          revision: s.cut,
          timeUs: at(),
          cursor: s.sequence,
          seed,
        },
        [
          {
            id: 'Input',
            format: 'semanticInput-1',
            read: () => ({ revision: s.cut, value: captureState(d) }),
          },
        ],
      )
    },
    close() {
      if (closed || busy) return
      engine.cancel(() => true, at(), 'close')
      closed = true
      record({ kind: 'close', atUs: at() })
      d.record.throughUs = at()
      d.queue = []
      d.outstanding = []
      acceptedAt.clear()
      pendingGaps.clear()
      d.recent = []
      d.undo = []
      d.redo = []
      s.held = {}
      s.suppressed = {}
      current.length = 0
    },
  }
  return ok(session)
}

/** Restore a detached candidate. Scope, grants and connected devices remain host-owned. */
export function restore(plan: Plan, bundle: unknown, options: Options = {}): Result<Session> {
  const candidate = execution.restore(bundle, {
    plan: JSON.stringify(plan.document),
    scope: options.scope ?? 'A',
    participants: [
      {
        id: 'Input',
        format: 'semanticInput-1',
        prepare(value, boundary) {
          const d = restoreState(value) as Data
          if (
            d.runtime.cut !== boundary.revision ||
            d.runtime.sequence !== boundary.cursor ||
            d.record.generation !== (options.generation ?? 1) ||
            d.record.player !== (options.player ?? 'p1') ||
            d.record.seed !== (options.seed ?? 17)
          )
            throw Error('scope')
          if (options.bindings && !sameData(d.runtime.bindings, options.bindings))
            throw Error('bindings')
          return { value: d }
        },
      },
    ],
  })
  if (!candidate.ok) return candidate
  const result = candidate.value.install()
  return create(plan, options, structuredClone(result.Input as Data))
}
