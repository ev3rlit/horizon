import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt, EngineFault, issue } from '../result.js'

const key = z.string().min(1).max(256)
const ordinal = z.int().nonnegative()
const field = z.strictObject({
  meaning: key,
  unit: key,
  target: key.optional(),
  generation: ordinal.optional(),
  clock: key.optional(),
})
const action = z.strictObject({
  min: z.int(),
  max: z.int(),
  effects: z.array(key).readonly(),
})

/** JSON contract for a single owner and a pre-linked predicate, without runtime state. */
export const interfaceSchema = z.strictObject({
  target: key,
  clock: key,
  version: z.int().positive().optional(),
  fields: z.record(key, field),
  actions: z.record(key, action),
  goal: z.strictObject({
    id: key,
    fields: z.array(key).nonempty().readonly(),
    ratio: z.tuple([key, key]).readonly().optional(),
  }),
})
export type InterfaceDefinition = z.infer<typeof interfaceSchema>
export type ActionSpec = z.infer<typeof action>
export type InterfaceAccess = Readonly<{
  subject: string
  revision: number
  fields: readonly string[]
  actions: readonly string[]
}>
type Stamp = { commit: number; timeUs: number }
export type InterfaceOwner = {
  run: string
  generation: number
  /** Qualified dependencies reported by the owner's compiled predicate. */
  reads: readonly string[]
  /** Advance commit before publishing a change, even within one tick. */
  stamp(): Stamp
  /** Read a field from this generation. */
  read(id: string): number
  /** Evaluate a pure predicate over the declared dependencies at the stamped time.
   * A session can reuse a boolean while those inputs and the authorized scope are unchanged. */
  condition(): boolean
  /** Authenticated projection. Advance revision on changes including revocation. */
  access(): InterfaceAccess
  /** Return whether the domain accepted the input, independently of goal achievement. */
  act(id: string, value: number): boolean
}
export type InterfaceSnapshot = Readonly<
  Stamp & {
    run: string
    generation: number
    target: string
    clock: string
    goal?: string
    version?: number
    subject: string
    revision: number
    values: Readonly<Record<string, number>>
    actions: Readonly<Record<string, ActionSpec>>
    condition: boolean | null
  }
>
export type InterfaceSession = {
  /** Read the current authorized projection. A null condition has no usable evidence. */
  observe(): InterfaceSnapshot
  /** Submit one physical input once. Replays cannot trigger the command again. */
  invoke(inputId: string, id: string, value: number): boolean
  /** Deliver an initial snapshot and subsequent refreshes until unsubscribed. */
  subscribe(receive: (value: InterfaceSnapshot) => void): () => void
  /** Publish after a source or policy change. */
  refresh(): void
  /** Count predicate evaluations, retained inputs and active listeners in this run only. */
  stats(): {
    evaluations: number
    evaluatedCommit: number | null
    commitEvaluations: number
    inputs: number
    subscriptions: number
    deliveryFailures: number
  }
  /** Drop listeners and input history and end this binding permanently. */
  close(): void
}
export type InterfacePlan = {
  readonly definition: InterfaceDefinition
  /** Bind private state and access policy for one execution. */
  open(owner: InterfaceOwner): InterfaceSession
}

function mismatch(path: (string | number)[]): never {
  throw new EngineFault(issue('interface.incompatible', { path, phase: 'compile' }))
}

/** Check field meanings and dimensions before sharing the plan across isolated runs. */
export function compileInterface(input: InterfaceDefinition): InterfacePlan {
  checkTree(input)
  const definition = freeze(interfaceSchema.parse(input))
  const { goal, fields, actions, clock, target } = definition
  for (const [id, f] of Object.entries(fields)) {
    if ((f.clock ?? clock) !== clock) mismatch(['fields', id, 'clock'])
    if ((f.target ?? target) !== target) mismatch(['fields', id, 'target'])
  }
  for (const [id, a] of Object.entries(actions)) if (a.min > a.max) mismatch(['actions', id, 'max'])
  goal.fields.forEach((id, i) => {
    if (!Object.hasOwn(fields, id)) mismatch(['goal', 'fields', i])
  })
  if (goal.ratio) {
    const [a, b] = goal.ratio
    if (!goal.fields.includes(a) || !goal.fields.includes(b)) mismatch(['goal', 'ratio'])
    if (fields[a].meaning !== fields[b].meaning || fields[a].unit !== fields[b].unit)
      mismatch(['goal', 'ratio', 1])
  }
  return Object.freeze({
    definition,
    open(owner: InterfaceOwner) {
      key.parse(owner.run)
      ordinal.parse(owner.generation)
      const expected = goal.fields.map((name) => target + '.' + name).sort()
      if (!sameData(expected, [...owner.reads].sort())) mismatch(['goal', 'fields'])
      for (const [id, f] of Object.entries(fields)) {
        if ((f.generation ?? owner.generation) !== owner.generation)
          mismatch(['fields', id, 'generation'])
      }
      return connect(definition, owner)
    },
  })
}

type PredicateResult = {
  stamp: Stamp
  access: InterfaceAccess
  predicate: InterfaceOwner['condition']
  dependencies: number[]
  value: boolean
}

// Compare the same detached scope both for reuse and across a single observation.
function sameScope(a: Stamp, left: InterfaceAccess, b: Stamp, right: InterfaceAccess) {
  return (
    a.commit === b.commit &&
    a.timeUs === b.timeUs &&
    left.subject === right.subject &&
    left.revision === right.revision &&
    left.fields.length === right.fields.length &&
    left.actions.length === right.actions.length &&
    left.fields.every((id, i) => id === right.fields[i]) &&
    left.actions.every((id, i) => id === right.actions[i])
  )
}

function connect(spec: InterfaceDefinition, owner: InterfaceOwner): InterfaceSession {
  const { run, generation } = owner
  const { target, clock } = spec
  const listeners = new Set<(value: InterfaceSnapshot) => void>()
  const inputs = new Set<string>()
  let closed = false
  let evaluations = 0
  let evaluatedCommit: number | null = null
  let commitEvaluations = 0
  let deliveryFailures = 0
  // The plan binds one goal and this session binds one run and generation.
  let last: PredicateResult | undefined
  function currentOwner() {
    if (closed) throw new EngineFault(issue('interface.closed'))
    if (owner.run !== run || owner.generation !== generation)
      throw new EngineFault(
        issue('interface.stale', { path: [owner.run !== run ? 'run' : 'generation'] }),
      )
  }
  function access() {
    const { subject, revision, fields, actions } = owner.access()
    return {
      subject: key.parse(subject),
      revision: ordinal.parse(revision),
      fields: [...fields],
      actions: [...actions],
    }
  }
  function stamp() {
    const { commit, timeUs } = owner.stamp()
    return { commit: ordinal.parse(commit), timeUs: ordinal.parse(timeUs) }
  }
  function observe(): InterfaceSnapshot {
    const prior = last
    last = undefined
    currentOwner()
    const policy = access()
    const before = stamp()
    const values: Record<string, number> = Object.create(null)
    let candidate: PredicateResult | undefined
    for (const id of policy.fields) {
      if (!Object.hasOwn(spec.fields, id)) continue
      const result = attempt(() => owner.read(id))
      if (result.ok && Number.isFinite(result.value)) values[id] = result.value
    }
    if (spec.goal.fields.every((id) => Object.hasOwn(values, id))) {
      const result = attempt(() => {
        const predicate = owner.condition
        if (
          prior &&
          prior.predicate === predicate &&
          sameScope(prior.stamp, prior.access, before, policy) &&
          spec.goal.fields.every((id, i) => Object.is(prior.dependencies[i], values[id]))
        )
          return prior

        evaluations++
        if (evaluatedCommit !== before.commit) {
          evaluatedCommit = before.commit
          commitEvaluations = 0
        }
        commitEvaluations++
        const value = predicate.call(owner)
        if (typeof value !== 'boolean') return
        const dependencies = spec.goal.fields.map((id) => values[id])
        return { stamp: before, access: policy, predicate, dependencies, value }
      })
      if (result.ok) candidate = result.value
    }
    const after = stamp()
    const current = access()
    currentOwner()
    const consistent = sameScope(before, policy, after, current)
    // Never publish or retain evidence from an interrupted read, denial or failed predicate.
    last = consistent ? candidate : undefined
    const condition = last?.value ?? null
    const allowed = Object.entries(spec.actions).filter(([id]) => current.actions.includes(id))
    return freeze({
      run,
      generation,
      target,
      clock,
      ...(condition !== null ? { goal: spec.goal.id, version: spec.version ?? 1 } : {}),
      ...after,
      subject: current.subject,
      revision: current.revision,
      values: consistent ? { ...values } : {},
      condition,
      actions: consistent ? Object.fromEntries(allowed) : {},
    })
  }
  return {
    observe,
    invoke(inputId, id, value) {
      if (
        closed ||
        !key.safeParse(inputId).success ||
        typeof id !== 'string' ||
        !Object.hasOwn(spec.actions, id)
      )
        return false
      currentOwner()
      const policy = access()
      currentOwner()
      const action = spec.actions[id]
      if (
        !policy.actions.includes(id) ||
        !Number.isSafeInteger(value) ||
        value < action.min ||
        value > action.max
      )
        return false
      const token = JSON.stringify([policy.subject, inputId])
      if (inputs.has(token)) return false
      inputs.add(token)
      return owner.act(id, value)
    },
    subscribe(receive) {
      const initial = observe()
      const deliver = (s: InterfaceSnapshot) => receive(s)
      listeners.add(deliver)
      try {
        deliver(initial)
      } catch (error) {
        listeners.delete(deliver)
        throw error
      }
      return () => listeners.delete(deliver)
    },
    refresh() {
      // A listener can revoke permission or unsubscribe the next listener.
      for (const deliver of [...listeners]) {
        if (!listeners.has(deliver)) continue
        const snapshot = observe()
        // The owner's read or predicate may itself detach this subscription.
        if (!listeners.has(deliver)) continue
        try {
          deliver(snapshot)
        } catch {
          // The owner's commit has already happened. Isolate downstream delivery errors.
          deliveryFailures++
        }
      }
    },
    stats: () => ({
      evaluations,
      evaluatedCommit,
      commitEvaluations,
      inputs: inputs.size,
      subscriptions: listeners.size,
      deliveryFailures,
    }),
    close() {
      closed = true
      last = undefined
      listeners.clear()
      inputs.clear()
    },
  }
}
