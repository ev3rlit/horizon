import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { err, issue, ok, type Result } from '../result.js'
import type { InterfaceDefinition, InterfaceSnapshot } from './ports.js'

const key = z.string().min(1).max(256)
const readOnly = z.boolean().optional()
const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list'), readOnly }),
  z.strictObject({
    op: z.literal('read'),
    id: key,
    ref: key.optional(),
    events: z.literal(true).optional(),
    readOnly,
  }),
  z.strictObject({
    op: z.literal('run'),
    id: key,
    basis: key,
    inputId: key.regex(/^in-.+/),
    action: key,
    value: z.int(),
    readOnly,
  }),
  z.strictObject({ op: z.literal('resolve'), id: key, ref: key, readOnly }),
])
type Request = z.infer<typeof request>
type Run = Extract<Request, { op: 'run' }>
type Commit = { commit: number; timeUs: number }
type Execution = Commit & { run: string; generation: number; dependency?: string }
type InputResult =
  | { status: 'applied'; delivery: 'delivered' | 'failed'; commit: number; atUs: number }
  | { status: 'rejected'; delivery: 'none'; code?: string }
  | { status: 'pending' | 'unknown'; delivery: 'unconfirmed' }

export type InterfaceGrant = {
  revision: number
  fields: readonly string[]
  actions: readonly string[]
  submit?: boolean
  events?: boolean
  orders?: 'detail' | 'status'
  resolve?: boolean
  errors?: readonly string[]
}
export type InterfacePolicy = Readonly<Record<string, InterfaceGrant>>
export type InterfaceSource = {
  /** Unique for the lifetime of this owner, execution and target. Never recycle an ID. */
  id: string
  definition: InterfaceDefinition
  criterion: { metric: string; minimum: number; unit: string }
  actions: Record<string, { name: string; unit: string; effect: string; requires?: string }>
  /** Optional fast path. The stamp must cover every change in values, predicate and permissions.
   * Include private validity changes in dependency. Never include it in a public result. */
  stamp?(subject: string): Execution
  /** Read the owner's consistent snapshot for this authenticated subject. */
  observe(subject: string): InterfaceSnapshot
  /** Recheck the action in the authoritative domain and return only its actual outcome. */
  execute(subject: string, input: string, action: string, value: number): InputResult
  /** Inspect retained public cues without advancing the receiver's delivery position. */
  events?(): { gap: boolean; entries: readonly { key: string; timeUs: number; cue: string }[] }
  /** Project the original order from trusted evidence, without forwarding raw host reports. */
  order?: {
    /** Return a reference only while this subject is allowed to inspect it. */
    ref(subject: string): string | undefined
    /** Read the approved public fields, with no acknowledgement or settlement. */
    read(): { recordRevision: number; status: string; [key: string]: unknown }
    /** Check the original envelope at most once per terminal outcome. */
    resolve(): void
  }
}

export type InterfaceConnection = {
  /** Evaluate a strict public request under this connection's current authority. */
  call(request: unknown): Result<unknown>
  /** A transport must discard replies queued before the current epoch. */
  epoch(): number
  /** Clear every previously displayed value when the authenticated scope changes. */
  onInvalidate(listener: () => void): () => void
}

function failure(code: 'unavailable' | 'denied' | 'argument' | 'conflict' | 'stale') {
  return err(
    issue('interface.' + code, {
      kind: code === 'unavailable' ? 'failure' : 'rejection',
      phase: code === 'argument' ? 'validation' : 'runtime',
    }),
  )
}

function project(
  source: InterfaceSource,
  grant: InterfaceGrant,
  raw: InterfaceSnapshot,
  revision: number,
  basis: string,
) {
  const { definition, criterion } = source
  const values: Record<string, number> = Object.create(null)
  const units: Record<string, string> = Object.create(null)
  for (const field of grant.fields) {
    if (
      !Object.hasOwn(definition.fields, field) ||
      !Object.hasOwn(raw.values, field) ||
      !Number.isFinite(raw.values[field])
    )
      throw Error()
    values[field] = raw.values[field]
    units[field] = definition.fields[field].unit
  }
  const goal = definition.goal.fields.every((field) => Object.hasOwn(values, field))
  if (
    goal &&
    (typeof raw.condition !== 'boolean' ||
      raw.goal !== definition.goal.id ||
      raw.version !== (definition.version ?? 1))
  )
    throw Error()
  const actions = Object.fromEntries(
    grant.actions.map((id) => {
      if (
        !Object.hasOwn(raw.actions, id) ||
        !Object.hasOwn(source.actions, id) ||
        !Object.hasOwn(definition.actions, id)
      )
        throw Error()
      const { min, max } = raw.actions[id]
      const { name, unit, effect, requires } = source.actions[id]
      if (requires && !Object.hasOwn(values, requires)) throw Error()
      return [
        id,
        {
          version: definition.version ?? 1,
          input: { kind: 'integer', name, min, max, unit },
          effect,
          readiness: !requires ? 'unchecked' : values[requires] > 0 ? 'ready' : 'blocked',
        },
      ] as const
    }),
  )
  return freeze({
    id: source.id,
    basis,
    run: raw.run,
    generation: raw.generation,
    target: raw.target,
    clock: raw.clock,
    commit: raw.commit,
    timeUs: raw.timeUs,
    subject: raw.subject,
    revision,
    values: { ...values },
    units: { ...units },
    ...(goal ? { goal: raw.goal, version: raw.version, criterion: { ...criterion } } : {}),
    condition: goal ? raw.condition : null,
    actions,
  })
}
type View = ReturnType<typeof project>
type Cached = { stamp: Execution; view: View; sample?: InterfaceSnapshot }
type Input = { body: Run; unit: string; result?: InputResult }

/** Attach trusted sources to one owner. Keep the host private. Only the connection crosses
 * the player boundary. Allocate opaque, never reused bases in the host, outside game time. */
export function createInterfaceHost(sources: readonly InterfaceSource[], allocateBasis: () => string) {
  const targets = new Map(sources.map((source) => [source.id, source]))
  if (targets.size !== sources.length) throw Error('interface.duplicate')
  const policies = new Map<string, InterfacePolicy>()
  const clients = new Set<{ subject: string; invalidate: () => () => void }>()
  const cache = new Map<string, Cached>()
  const identities = new Map<string, string>()
  const inputs = new Map<string, Map<string, Input>>()
  const counts = new Map<string, number>()
  let checks = 0
  let active = true
  /** Invalidate an execution before detaching its owner or replacing its target generation. */
  function retire(id: string) {
    if (!targets.delete(id)) return
    identities.delete(id)
    for (const [key, entry] of cache) if (entry.view.id === id) cache.delete(key)
    const affected = [...clients].filter((client) =>
      Object.hasOwn(policies.get(client.subject) ?? {}, id),
    )
    for (const clear of affected.map((client) => client.invalidate())) clear()
  }
  function pin(source: InterfaceSource, stamp: Execution) {
    const identity = JSON.stringify([
      stamp.run,
      stamp.generation,
      source.definition.target,
      source.definition.clock,
    ])
    const prior = identities.get(source.id)
    if (prior !== undefined && prior !== identity) {
      retire(source.id)
      throw Error('interface.stale')
    }
    identities.set(source.id, identity)
  }
  /** Replace an authenticated subject's detached policy and synchronously revoke the prior audience. */
  function setPolicy(subject: string, next: InterfacePolicy) {
    checkTree(next)
    if (sameData(policies.get(subject), next)) return
    policies.set(subject, freeze(structuredClone(next)))
    for (const [id, entry] of cache) if (entry.view.subject === subject) cache.delete(id)
    // Revoke the whole audience before the first reentrant display callback.
    const notify = [...clients]
      .filter((client) => client.subject === subject)
      .map((client) => client.invalidate())
    for (const clear of notify) clear()
  }

  function observation(
    source: InterfaceSource,
    subject: string,
    grant: InterfaceGrant,
    valid: () => boolean,
  ) {
    const scope = JSON.stringify([source.id, subject])
    const old = cache.get(scope)
    try {
      const stamp = source.stamp ? { ...source.stamp(subject) } : undefined
      if (stamp) pin(source, stamp)
      if (stamp && old && sameData(old.stamp, stamp)) return old.view
      const raw = source.observe(subject)
      if (!stamp) pin(source, raw)
      const { run, generation, commit, timeUs } = raw
      if (
        raw.subject !== subject ||
        raw.clock !== source.definition.clock ||
        raw.target !== source.definition.target ||
        (stamp &&
          (stamp.commit !== commit ||
            stamp.timeUs !== timeUs ||
            stamp.run !== run ||
            stamp.generation !== generation ||
            !sameData(stamp, source.stamp?.(subject))))
      )
        throw Error()
      if (!valid()) throw Error()
      if (!stamp && old && sameData(old.sample, raw)) return old.view
      const stable = stamp && old && sameData({ ...stamp, timeUs: 0 }, { ...old.stamp, timeUs: 0 })
      const basis = stable ? old.view.basis : allocateBasis()
      const view = project(source, grant, raw, grant.revision, basis)
      if (!valid()) throw Error()
      cache.set(scope, {
        stamp: { ...(stamp ?? { run, generation, commit, timeUs }) },
        view,
        sample: stamp ? undefined : structuredClone(raw),
      })
      const group = JSON.stringify([source.id, subject, grant.revision, commit])
      counts.set(group, (counts.get(group) ?? 0) + 1)
      return view
    } catch (error) {
      cache.delete(scope)
      throw error
    }
  }
  function inputRecord(input: Input, grant: InterfaceGrant) {
    const { id, inputId: ref, action, value } = input.body
    const result = input.result
    const header = { id, ref, action, value, unit: input.unit, recordRevision: result ? 2 : 1 }
    if (!result) return { ...header, status: 'accepted', delivery: 'none' }
    const { status, delivery } = result
    const record = { ...header, status, delivery }
    if (status === 'applied') return { ...record, commit: result.commit, atUs: result.atUs }
    if (status === 'rejected' && result.code && grant.errors?.includes(result.code))
      return { ...record, code: result.code }
    return record
  }

  function dispatch(
    q: Request,
    subject: string,
    policy: InterfacePolicy,
    write: boolean,
    valid: () => boolean,
  ): Result<unknown> {
    const ledger = inputs.get(subject)
    if (q.op === 'list') {
      const entries = []
      for (const [id, source] of targets) {
        if (!Object.hasOwn(policy, id)) continue
        const grant = policy[id]
        const refs: string[] = []
        const ref = grant.orders && source.order?.ref(subject)
        if (!ref && !grant.fields.length && !grant.actions.length) continue
        if (ref) refs.push(ref)
        for (const [key, input] of ledger ?? [])
          if (input.body.id === id && grant.actions.includes(input.body.action)) refs.push(key)
        entries.push({
          id,
          target: source.definition.target,
          canSubmit: write && !!grant.submit && grant.actions.length > 0,
          canResolve: write && !!grant.resolve && !!ref,
          refs,
        })
      }
      return ok(freeze(entries))
    }
    const source = targets.get(q.id)
    if (!source || !Object.hasOwn(policy, q.id)) return failure('denied')
    const grant = policy[q.id]
    if (q.op === 'run') {
      if (!write || !grant.submit || !grant.actions.includes(q.action)) return failure('denied')
      const previous = ledger?.get(q.inputId)
      if (previous) {
        const other = previous.body
        if (
          q.id !== other.id ||
          q.action !== other.action ||
          q.value !== other.value ||
          q.basis !== other.basis
        )
          return failure('conflict')
        return ok(freeze(inputRecord(previous, grant)))
      }
      const view = observation(source, subject, grant, valid)
      if (view.basis !== q.basis) return failure('stale')
      const { min, max, unit } = view.actions[q.action].input
      if (q.value < min || q.value > max) return failure('argument')
      if (!valid()) return failure('stale')
      const records = inputs.get(subject) ?? new Map<string, Input>()
      if (records.has(q.inputId)) return failure('conflict')
      inputs.set(subject, records)
      const input: Input = { body: q, unit }
      records.set(q.inputId, input)
      try {
        input.result = source.execute(subject, q.inputId, q.action, q.value)
      } catch {
        // No evidence of rollback. Retain the key even if the owner threw after committing.
        input.result = { status: 'unknown', delivery: 'unconfirmed' }
      }
      return ok(freeze(inputRecord(input, grant)))
    }
    if (q.op === 'read' && q.events) {
      if (q.ref) return failure('argument')
      if (!grant.events || !source.events) return failure('denied')
      const { gap, entries } = source.events()
      return ok(freeze({ gap, entries: entries.map(({ key, timeUs, cue }) => ({ key, timeUs, cue })) }))
    }
    if (q.ref) {
      const input = ledger?.get(q.ref)
      if (q.op === 'read' && input?.body.id === q.id && grant.actions.includes(input.body.action))
        return ok(freeze(inputRecord(input, grant)))
      const order = source.order
      if (!grant.orders || !order || order.ref(subject) !== q.ref) return failure('denied')
      if (q.op === 'resolve') {
        if (!write || !grant.resolve || !valid()) return failure('denied')
        order.resolve()
      }
      const { code, ...detail } = order.read()
      const { recordRevision, status } = detail
      if (typeof code === 'string' && grant.errors?.includes(code)) detail.code = code
      return ok(
        freeze({
          ...(grant.orders === 'detail' ? detail : { recordRevision, status }),
          id: q.id,
          ref: q.ref,
        }),
      )
    }
    if (!grant.fields.length) return failure('denied')
    return ok(observation(source, subject, grant, valid))
  }

  /** Bind a trusted principal, with an optional transport-level write prohibition. */
  function attach(principal: string, readOnly = false) {
    let epoch = 0
    let closed = false
    let sequence = 0
    const listeners = new Set<() => void>()
    const client = {
      subject: principal,
      invalidate() {
        epoch++
        return () => {
          for (const clear of [...listeners]) {
            try {
              clear()
            } catch {
              /* One failed display must not block revocation on the others. */
            }
          }
        }
      },
    }
    if (!active) throw Error('interface.closed')
    clients.add(client)
    function call(raw: unknown): Result<unknown> {
      const subject = client.subject
      const policy = policies.get(subject)
      const start = epoch
      const current = () => active && !closed && epoch === start && policy === policies.get(subject)
      checks++
      sequence++
      if (!current() || !policy) return failure('denied')
      let result: Result<unknown>
      try {
        checkTree(raw)
        const parsed = request.safeParse(raw)
        if (!parsed.success) return failure('argument')
        const q = parsed.data
        if (!current()) return failure('stale')
        result = dispatch(q, subject, policy, !readOnly && !q.readOnly, current)
      } catch {
        result = failure('unavailable')
      }
      return current() ? result : failure('stale')
    }
    const connection: InterfaceConnection = Object.freeze({
      call,
      epoch: () => epoch,
      onInvalidate(listener: () => void) {
        if (!closed) listeners.add(listener)
        return () => listeners.delete(listener)
      },
    })
    return {
      connection,
      authenticate(next: string) {
        if (closed || !active) return
        client.subject = next
        client.invalidate()()
      },
      /** Capture one synchronous operation. Recheck its audience before crossing a queued transport. */
      prepare(raw: unknown) {
        const start = epoch
        const expected = sequence + 1
        const subject = client.subject
        const policy = policies.get(subject)
        const result = call(raw)
        const current = () =>
          active &&
          !closed &&
          epoch === start &&
          sequence === expected &&
          policies.get(subject) === policy
        // Compare queued reads with live evidence, including revisions that can change
        // without advancing the game clock. Never repeat a command or a settlement.
        const q = result.ok ? request.parse(raw) : undefined
        return () => {
          if (!current()) return failure('stale')
          if (q && policy && q.op !== 'run') {
            try {
              const read = q.op === 'resolve' ? { ...q, op: 'read' as const } : q
              const latest = dispatch(read, subject, policy, !readOnly && !q.readOnly, current)
              if (!current() || !sameData(result, latest)) return failure('stale')
            } catch {
              return failure('unavailable')
            }
          }
          return result
        }
      },
      close() {
        if (closed) return
        closed = true
        clients.delete(client)
        client.invalidate()()
        listeners.clear()
      },
    }
  }
  return {
    attach,
    setPolicy,
    retire,
    stats: () => ({
      checks,
      retained: cache.size,
      builds: [...counts].map(([key, count]) => {
        const [id, subject, revision, commit] = JSON.parse(key)
        return { id, subject, revision, commit, count }
      }),
    }),
    close() {
      active = false
      for (const clear of [...clients].map((client) => client.invalidate())) clear()
      clients.clear()
      targets.clear()
      identities.clear()
      cache.clear()
      inputs.clear()
      policies.clear()
    },
  }
}
