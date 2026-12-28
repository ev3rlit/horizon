import {
  evaluateModelCandidate,
  inspectModelArguments,
  openModelMaterializer,
  proposeModelEdit,
  type ModelSource,
} from '../../../packages/engine/src/modeling'
import { publication } from './binding'
import { displaced } from './pressings'
import { value } from './fender'

// One edit history per binding owner. Poses, camera changes and paint never re-open it.
export function wingEditor(source: ModelSource, initial: number) {
  const owner = publication(displaced(source, initial))
  const { doc } = owner
  let approved = initial
  let candidate = value(evaluateModelCandidate(doc.read().model.plan))
  const emit = openModelMaterializer()
  let detail = value(emit(candidate.model.parts, 0).result)
  return {
    ...owner,
    edit(mm: number) {
      if (mm === approved) return { detail, created: [], reused: [] }
      if (!Number.isFinite(mm) || mm < 0 || mm > 12) throw Error('Outside press travel')
      const { scope, model, file } = doc.read()
      const control = inspectModelArguments(model).find((a) => a.call === 'flare' && a.field === 'delta')
      if (!control) throw Error('Missing press control')
      const request = proposeModelEdit(
        model.plan,
        scope,
        control,
        [mm ? -mm / 1000 : 0, 0, 0],
        file?.revision,
      )
      const next = value(value(doc.stage(request)).complete()).model
      const result = value(candidate.next(next.plan))
      const display = emit(result.model.parts, next.plan.revision)
      detail = value(display.result)
      candidate = result
      approved = mm
      return {
        detail,
        created: display.created,
        reused: result.trace.filter((t) => t.action === 'reuse').map((t) => t.call),
      }
    },
  }
}
