import { declarationSource, type SourceSpan } from '../../../packages/engine/src/authoring'
import {
  compileInspectorResult,
  type Reading,
  type InspectionStep,
} from '../../../packages/engine/src/inspection'
import type { DeclarationText, ReviewFailure } from '../../../packages/engine/src/review'

export type RowRequest = { tool: DeclarationText; input: unknown }
export type RowStep = Pick<InspectionStep, 'kind' | 'id'> & { source: SourceSpan; previous?: SourceSpan }
export type RowReport = { ok: true; id: string; values: readonly Reading[]; steps: readonly RowStep[] }
export type RowReview = RowReport | ReviewFailure

/** A worker returns plain readings and locations only. It never hands a
 * compiled reader, mutable editor reference or world to another context. */
export function reviewRows({ tool, input }: RowRequest): RowReview {
  const doc = declarationSource(tool.text, tool.format, tool.name)
  const source = doc.read()
  const plan = source.ok ? compileInspectorResult(source.value) : source
  if (!plan.ok) return { ...plan, locations: doc.diagnose(plan.error) }
  const values = plan.value.read(input)
  if (!values.ok) return { ...values, locations: doc.diagnose(values.error) }
  const steps: RowStep[] = []
  for (const { kind, id, source, previous } of plan.value.steps) {
    const at = doc.span(source)
    if (!at.ok) return { ...at, locations: doc.diagnose(at.error) }
    const origin = previous && doc.span(previous)
    if (origin && !origin.ok) return { ...origin, locations: doc.diagnose(origin.error) }
    steps.push({ kind, id, source: at.value, ...(origin ? { previous: origin.value } : {}) })
  }
  return { ok: true, id: plan.value.ir.id, values: values.value, steps }
}
