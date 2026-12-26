import { declarationSource } from '../../../engine/src/authoring'
import { err, issue } from '../../../engine/src/result'
import { reviewer } from '../../../engine/src/review'
import type { SourceDraft } from './editor'
import { planWorld, type DocumentState } from './edit'

/** Only explicit model tags opt into the SDK's model checker. All other inputs keep
 * their existing parser, including untagged worlds and workspace imports. */
export function readDeclaration(text: string, format: SourceDraft['format'], file?: string) {
  const source = declarationSource(text, format, file)
  const input = source.read()
  const data = input.ok ? input.value : undefined
  const kind = data && typeof data === 'object' && 'kind' in data ? data.kind : undefined
  const model = kind === 'model3d' || kind === 'modeling.source'
  const editable = kind === 'modeling.source' && data && typeof data === 'object' ? data : undefined
  if (model) {
    const review = reviewer().validate(source)
    // Missing external inputs can be supplied in the inspector. Keep the error
    // visible on the source and never admit a model into the game document.
    if (!review.ok)
      return {
        source,
        model,
        editable: review.error.code === 'model.missingAsset' ? editable : undefined,
        input: err(review.error),
      }
  }
  return { source, model, editable, input }
}

/** The declaration tab can inspect a model. Only worlds can replace the current game. */
export function worldInput({ model, input }: ReturnType<typeof readDeclaration>) {
  return model && input.ok
    ? err(
        issue('editor.modelSource', {
          kind: 'rejection',
          phase: 'validation',
          path: ['kind'],
          message: '모델 원본은 선언 탭에서 검사할 수 있습니다. 월드로 열거나 적용할 수 없습니다.',
        }),
      )
    : input
}

export function inspectDeclaration(game: DocumentState, draft: SourceDraft) {
  const { source, model, editable, input } = readDeclaration(draft.text, draft.format)
  const plan =
    input.ok && !model
      ? planWorld(game, [
          { kind: 'replace', world: input.value, revision: draft.revision, document: draft.document },
        ])
      : input
  return {
    model,
    editable,
    error: plan.ok ? undefined : plan.error,
    where: plan.ok ? undefined : source.diagnose(plan.error)[0],
  }
}
