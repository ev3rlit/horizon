import { canonical } from '../interval.js'
import { asIssue, causedBy, issue, type EngineIssue, type SourcePath } from '../result.js'
import { CompositionError } from './calculation.js'
import type { Expression, Reason } from './schema.js'

export type BoundReason<T> = {
  code: string
  details?: { id: string; read: (context: T) => number }[]
}

export function bindReason<T>(
  why: Required<Reason>,
  path: SourcePath,
  expression: (value: Expression, path: SourcePath) => (context: T) => number,
): BoundReason<T> {
  const { code, details } = why
  const ids = new Set<string>()
  return {
    code,
    details: details.map(({ id, value }, index) => {
      const at = [...path, 'details', index]
      if (ids.has(id))
        throw new CompositionError([...at, 'id'], '중복된 오류 정보 이름 ' + id, 'error.duplicateDetail')
      ids.add(id)
      return { id, read: expression(value, [...at, 'value']) }
    }),
  }
}

/** Capture the failing stage before rolling it back. The first broken detail
 * explains the partial record. Only cancellation and invariants take priority
 * over the authored code, preserving the original refusal in their chain. */
export function explain<T>(
  op: BoundReason<T> & { kind: 'ensure' | 'reject' | 'fail'; path: SourcePath },
  ctx: T,
): EngineIssue {
  const kind = op.kind === 'fail' ? 'failure' : 'rejection'
  const path = op.path
  if (!op.details) return issue(op.code, { kind, path })
  const details: Record<string, number> = {}
  for (const item of op.details) {
    try {
      details[item.id] = canonical(item.read(ctx))
    } catch (error) {
      const fault = asIssue(error)
      const original = issue(op.code, { kind, path, context: { details, failedDetail: item.id } })
      return fault.kind === 'invariant' || fault.kind === 'cancelled'
        ? causedBy(fault, original)
        : causedBy(original, fault)
    }
  }
  return issue(op.code, { kind, path, context: { details } })
}
