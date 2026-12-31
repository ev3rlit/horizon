import type { GroupHooks, SubmissionReceipt } from '../../integration/group'
import type { DisplayIdentity, HostContext } from '../../host/types'
import type { FarReport } from './types'
import type { ExecutionPolicy } from '../../ir/types'

export type FarBinding = Readonly<{
  residency?: import('../../representation/residency').Residency
  validate(ctx: HostContext, generation: number, cut: boolean): void
  limits(execution?: ExecutionPolicy['limits']): NonNullable<ExecutionPolicy['limits']>
  lost(): void
  forget(view: string): void
  report(view: string, submission: number): FarReport | undefined
}>
// Keep capabilities off public receipt data. A copied receipt or reused display ID is not evidence.
export const stagedBy = new WeakMap<DisplayIdentity, { hooks: GroupHooks; views: readonly string[] }>()
export const acceptedByGroup = new WeakMap<SubmissionReceipt, GroupHooks>()
