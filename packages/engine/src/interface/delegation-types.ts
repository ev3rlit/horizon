import type { IntentArguments } from './approval.js'
import type { Result } from '../result.js'

export type DelegatedStep = {
  action: string
  version: number
  target: string
  value: number
  effects: string[]
  limits: Record<string, number>
  requires: string[]
}
export type DelegatedPlan = {
  id: string
  step: string
  candidates: DelegatedStep[]
  replacements: { from: string; to: string }[]
}
export type DelegationPolicy = {
  /** Fresh, public identifier for this execution, issued by the trusted adapter. */
  publicId: string
  lineage: string
  grant: string
  owner: string
  delegate: string
  actor: string
  generation: number // game/target generation
  clock: string
  startUs: number
  expiresUs: number
  throughUs: number
  definition: string
  intent: IntentArguments & { id: string }
  rules: string
  mode: 'fixed' | 'scope'
  limits: Record<string, number>
  requests: number
  replacements: number
  /** Ordered, read-only checks supported by the state owner. */
  prerequisites?: string[]
  access: Record<string, { read: boolean; edit: string[]; execute?: boolean; resolve?: boolean }>
  /** Generate the finite coexisting plans for an authorized intent revision. */
  generate(intent: IntentArguments): DelegatedPlan[]
  /** Validate domain constraints including changes to the goal and budget. */
  validate(intent: IntentArguments): boolean
  /** Optional goal-specific ceiling, always intersected with the grant. */
  budget?(intent: IntentArguments): Record<string, number>
  /** Inspect the current owner's permission intersection, cost and execution conditions. */
  inspect(
    step: DelegatedStep,
    intent: IntentArguments,
  ): {
    allowed: boolean
    available: boolean
    passed?: string[]
    satisfied: boolean
    timeUs: number
    cost: Record<string, number>
  }
}
export type DelegationReview = {
  execution: string
  scope?: { candidates: DelegatedStep[]; replacements: DelegatedPlan['replacements']; limit: number }
  lineage: string
  grant: string
  intent: string
  generation: number
  revision: number
  plan: string
  planRevision: number
  step: string
  selected: DelegatedStep
  approval: number
}
export type DelegationEvidence = {
  status: 'applied' | 'rejected'
  peer: string
  message: unknown
  receipt: unknown
  cost: Record<string, number>
  effects: string[]
  atUs: number
  commit: number
}
export type DelegationOutcome = {
  status: 'applied' | 'rejected' | 'pending' | 'unknown'
  evidence?: DelegationEvidence
}
export type DelegatedOrder = {
  id: string
  review: DelegationReview
  status: 'accepted' | 'applied' | 'rejected' | 'cancelled' | 'pending' | 'unknown'
  reserved: Record<string, number>
  spent: Record<string, number>
  generation: number
  recordRevision: number
  evidence?: DelegationEvidence
}
export type DelegationSnapshot = {
  generation: number
  intent: IntentArguments & { id: string }
  requests: number
  replacements: number
  reserved: Record<string, number>
  spent: Record<string, number>
  orders: DelegatedOrder[]
  plans: {
    id: string
    revision: number
    approved: boolean
    closed: boolean
    definition: DelegatedPlan
  }[]
  disputed: string[]
  revoked: boolean
}
export interface DelegationHost {
  /** Read a private immutable archive, never for a player connection. */
  read(): DelegationSnapshot
  /** Read only authorized intent arguments. */
  intent(principal: string): (IntentArguments & { id: string }) | undefined
  /** Project one order for a currently authorized reader. */
  order(
    principal: string,
    id: string,
  ):
    | {
        id: string
        ref: string
        status: string
        recordRevision: number
        spent?: Record<string, number> | null
        reserved?: Record<string, number>
        intentRevision?: number
      }
    | undefined
  /** Count actual invocations of the plan generator on this host. */
  generations(): number
  /** Commit an authorized intent edit and retire old approvals atomically. */
  edit(
    principal: string,
    change: { revision: number; replace: IntentArguments['arguments'] },
  ): Result<IntentArguments>
  /** Issue a one-use review for the current plan. */
  review(principal: string, plan: string): DelegationReview | undefined
  /** Bind the owner's review to this exact revision. */
  approve(principal: string, review: DelegationReview): boolean
  /** Select a preauthorized alternative before submission. */
  replace(principal: string, plan: string, action: string): DelegationReview | undefined
  /** Close one plan revision and require fresh approval for another listed candidate. */
  revise(principal: string, review: DelegationReview, action: string): boolean
  /** Record a successful read-only prerequisite on this plan revision. */
  check(principal: string, review: DelegationReview, requirement: string): boolean
  /** Admit one unique request against the shared grant. */
  submit(principal: string, id: string, review: DelegationReview): string
  /** Run the trusted owner's isolated command under the reservation. */
  commit(
    principal: string,
    id: string,
    apply: (
      order: DelegatedOrder,
      cost: Record<string, number>,
    ) => DelegationOutcome | Promise<DelegationOutcome>,
  ): Promise<string>
  /** Match the original transmission without running a command again. */
  resolve(principal: string, id: string, evidence: DelegationEvidence): string
  /** Reconcile retained evidence as an internal recovery procedure, never a player operation. */
  recover(id: string, evidence: DelegationEvidence): string
  /** Fence an unrecoverable pending result while retaining its reservation. */
  unknown(id: string): boolean
  /** Consent to resuming a proven unsent order under new ownership. */
  resume(principal: string, id: string): boolean
  /** Stop one plan without affecting its siblings. */
  cancel(principal: string, plan: string): boolean
  /** Withdraw execution for the grant. */
  revoke(principal: string): boolean
}
