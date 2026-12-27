import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt, EngineFault, issue } from '../result.js'

const name = z.string().min(1).max(256)
const counter = z.int().nonnegative()
const amounts = z.record(name, z.number().nonnegative())

/** Serializable identity of one reviewed step. Use a separate host per execution scope. */
export const planBindingSchema = z.strictObject({
  intent: name,
  revision: counter,
  plan: name,
  planRevision: counter,
  generation: counter,
  delegate: name,
  target: name,
  action: name,
  value: z.number(),
  effects: z.array(name).readonly(),
  scope: name.optional(),
  actor: name.optional(),
  definition: name.optional(),
  step: name.optional(),
  version: counter.optional(),
  clock: name.optional(),
})
export type PlanBinding = z.infer<typeof planBindingSchema>
type Amounts = Readonly<Record<string, number>>
type Outcome = 'applied' | 'rejected' | 'unknown'

export type ApprovalRecord = Readonly<{
  status: 'proposed' | 'approved' | 'accepted' | 'conflict' | 'cancelled' | Outcome
  revision: number
  request?: string
  requests: number
  reserved: Amounts
  spent: Amounts
}>

export type ApprovalPolicy = {
  owner: string
  binding: PlanBinding
  limits: Amounts
  expiresUs: number
  /** Read the owner's current binding, permission intersection, goal, clock and enforceable cost synchronously. */
  inspect(): {
    binding: PlanBinding
    allowed: boolean
    satisfied: boolean
    timeUs: number
    cost: Amounts
  }
}

export type ApprovalHost = {
  /** Authorize the reviewed step once, using a principal authenticated by the host. */
  approve(principal: string): boolean
  /** Reserve for the first eligible request and replay its receipt only for an identical binding. */
  submit(principal: string, request: string, binding: PlanBinding): ApprovalRecord
  /** Recheck with the state owner and run one synchronous write at most once. */
  commit(request: string, apply: () => { status: Outcome }): ApprovalRecord
  /** Reconcile an uncertain write using the owner's evidence for the original request. */
  settle(request: string, status: Exclude<Outcome, 'unknown'>): ApprovalRecord
  /** Stop before execution without undoing an applied or uncertain write. */
  cancel(principal: string): boolean
  /** Withdraw the owner's unused authority for this step. */
  revoke(principal: string): boolean
  /** Inspect the owner-side ledger, which stays bound to the original revision. */
  read(): ApprovalRecord
}

/** Bind a single step to a trusted, synchronous state owner. Keep the returned host private and project receipts with current read permissions. */
export function createApprovalHost(policy: ApprovalPolicy): ApprovalHost {
  const { inspect, owner, expiresUs } = policy
  checkTree({ owner, expiresUs, binding: policy.binding, limits: policy.limits })
  name.parse(owner)
  counter.parse(expiresUs)
  const approved = freeze(planBindingSchema.parse(policy.binding))
  const limits = freeze(amounts.parse(policy.limits))
  const zero: Amounts = freeze(Object.fromEntries(Object.keys(limits).map((key) => [key, 0])))
  let record: ApprovalRecord = freeze({
    status: 'proposed',
    requests: 0,
    revision: approved.revision,
    reserved: zero,
    spent: zero,
  })
  let charge = zero
  let writing = false
  const conflict = (): ApprovalRecord => freeze({ ...record, status: 'conflict' })
  function update(change: Partial<ApprovalRecord>): ApprovalRecord {
    record = freeze({ ...record, ...change })
    return record
  }
  function matches(binding: PlanBinding) {
    return attempt(() => checkTree(binding)).ok && sameData(binding, approved)
  }
  function quote(cap: Amounts): Amounts | undefined {
    const sampled = attempt(() => {
      const current = inspect()
      checkTree(current)
      return current
    })
    if (!sampled.ok || !sampled.value) return
    const current = sampled.value
    if (
      current.allowed !== true ||
      current.satisfied !== false ||
      !Number.isSafeInteger(current.timeUs) ||
      current.timeUs < 0 ||
      current.timeUs >= expiresUs ||
      !sameData(current.binding, approved)
    )
      return
    const cost = amounts.safeParse(current.cost)
    if (!cost.success) return
    for (const [key, amount] of Object.entries(cost.data)) {
      if (!Object.hasOwn(cap, key) || amount > cap[key]) return
    }
    return freeze({ ...zero, ...cost.data })
  }
  function stop(principal: string) {
    if (writing || principal !== owner || !['proposed', 'approved', 'accepted'].includes(record.status))
      return false
    update({ status: 'cancelled', reserved: zero })
    return true
  }
  function finish(status: Outcome) {
    if (status === 'applied') return update({ status, spent: charge, reserved: zero })
    if (status === 'rejected') return update({ status, reserved: zero })
    return update({ status: 'unknown' })
  }

  return {
    read: () => record,
    approve(principal) {
      if (writing || principal !== owner || record.status !== 'proposed') return false
      update({ status: 'approved' })
      return true
    },
    cancel: stop,
    revoke: stop,
    submit(principal, request, binding) {
      if (writing || principal !== approved.delegate || !name.safeParse(request).success)
        return conflict()
      writing = true
      try {
        if (!matches(binding)) return conflict()
        if (record.request) return record.request === request ? record : conflict()
        if (record.status !== 'approved') return conflict()
        const reserved = quote(limits)
        if (!reserved) return freeze({ ...record, status: 'rejected' })
        return update({ status: 'accepted', request, requests: 1, reserved })
      } finally {
        writing = false
      }
    },
    commit(request, apply) {
      if (writing || !record.request || record.request !== request) return conflict()
      if (record.status !== 'accepted') return record
      writing = true
      try {
        const checked = quote(record.reserved)
        if (!checked) return finish('rejected')
        charge = checked
        // An exception after entering the owner may follow an actual mutation.
        // Do not release the reservation or allow retries until reconciled.
        try {
          return finish(apply().status)
        } catch {
          return finish('unknown')
        }
      } finally {
        writing = false
      }
    },
    settle(request, status) {
      if (writing || !record.request || request !== record.request) return conflict()
      return record.status === 'unknown' ? finish(status) : record
    },
  }
}

type Argument = number | string | boolean
export type IntentArguments = { revision: number; arguments: Record<string, Argument> }

/** Replace existing, authorized scalar arguments atomically against one intent revision. */
export function editIntentArguments(
  source: IntentArguments,
  change: { revision: number; replace: Readonly<Record<string, Argument>> },
  editable: readonly string[],
) {
  return attempt(
    () => {
      checkTree({ source, change })
      const scalar = z.union([z.string(), z.boolean(), z.number()])
      const values = z.record(name, scalar)
      const current = z.strictObject({ revision: counter, arguments: values }).parse(source)
      const edit = z.strictObject({ revision: counter, replace: values }).parse(change)
      const reject = (code: string, path: string[]): never => {
        throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path }))
      }
      if (edit.revision !== current.revision) reject('intent.conflict', ['revision'])
      for (const [key, value] of Object.entries(edit.replace)) {
        if (
          !editable.includes(key) ||
          !Object.hasOwn(current.arguments, key) ||
          typeof value !== typeof current.arguments[key]
        )
          reject('intent.target', ['replace', key])
        current.arguments[key] = value
      }
      if (!sameData(current.arguments, source.arguments))
        current.revision = counter.parse(current.revision + 1)
      return freeze(current)
    },
    'validation',
    'intent.edit',
  )
}
