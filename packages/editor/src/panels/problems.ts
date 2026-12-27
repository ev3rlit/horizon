import { declarationSource } from '../../../engine/src/authoring'
import type { EngineIssue, SourcePath } from '../../../engine/src/result'
import type { Editor } from '../model/editor'
import { planWorld } from '../model/edit'
import { inspectDeclaration } from '../model/declaration'
import { indexLines, offsetFor } from '../model/reading'
import { resolveForm } from './forms'
import { linkedGame } from './controls'

export type Problem = {
  tool: string
  error: EngineIssue
  label: string
  field?: string
  range?: [number, number]
}
function sourceLocation(error: EngineIssue, text: string, format: 'json' | 'yaml', local?: SourcePath) {
  const source = declarationSource(text, format)
  // Schema diagnostics retain every absolute path in context. Only the
  // projected span belongs to an individual rule or component text area.
  const span = local?.length ? source.span(local) : undefined
  const point = span?.ok ? span.value : source.diagnose(error)[0]
  if (point) return [point.start.offset, point.end.offset] as [number, number]
}
// A game linker can report a whole rule as the failing site. For an
// unresolved reference, locate its operand in the original JSON as well.
function missingReference(
  editor: Editor,
  value: unknown,
  owner: string,
  at: SourcePath = [],
): SourcePath | undefined {
  if (!value || typeof value !== 'object') return
  if ('kind' in value && value.kind === 'ref' && 'component' in value) {
    const target = 'entity' in value ? value.entity : owner
    const entity = editor.game.world.simulation?.game.entities.find((e) => e.id === target)
    if (!entity) return [...at, 'entity']
    const fields =
      linkedGame(editor.game)
        ?.fields(entity.id)
        .filter((f) => f.ref.component === value.component) ?? []
    if (!fields.length) return [...at, 'component']
    if ('path' in value && Array.isArray(value.path)) {
      let possible = fields
      for (const [i, key] of value.path.entries()) {
        possible = possible.filter((f) => f.ref.path?.[i] === key)
        if (!possible.length) return [...at, 'path', i]
      }
    }
  }
  for (const [k, v] of Object.entries(value)) {
    const found = missingReference(editor, v, owner, [...at, Array.isArray(value) ? Number(k) : k])
    if (found) return found
  }
}
export function problems(editor: Editor) {
  const list: Problem[] = []
  for (const [tool, draft] of editor.forms) {
    const { form } = draft
    const command = resolveForm(draft)
    const plan = command.ok ? planWorld(editor.game, [command.value]) : command
    if (plan.ok) continue
    const text =
      form.kind === 'rule'
        ? form.source
        : form.kind === 'component' && form.mode === 'source'
          ? form.source
          : undefined
    const path = plan.error.path
    const at = path.findIndex((x) => x === 'rules' || x === 'components')
    const change = command.ok ? command.value.change : undefined
    const pinpoint =
      change && (change.kind === 'component' || change.kind === 'rule')
        ? missingReference(editor, change.value, change.owner)
        : undefined
    const field =
      form.kind === 'entity'
        ? '엔티티 ID'
        : form.kind === 'rule'
          ? text !== undefined
            ? '규칙 원문'
            : !form.form.id
              ? '규칙 ID'
              : !form.form.event
                ? '이벤트 이름'
                : path.includes('right')
                  ? '비교값'
                  : '효과 값'
          : form.kind === 'component'
            ? text !== undefined
              ? '컴포넌트 원문'
              : !form.name
                ? '컴포넌트 ID'
                : form.mode === 'derive'
                  ? '참조 컴포넌트'
                  : '초기값'
            : form.kind === 'initial'
              ? '초기값'
              : '편집 취소'
    list.push({
      tool,
      error: plan.error,
      field,
      label: editor.definition(tool).title,
      ...(text !== undefined && {
        range: sourceLocation(
          plan.error,
          text,
          'json',
          pinpoint ?? (at < 0 ? path : path.slice(at + 2)),
        ),
      }),
    })
  }
  for (const [tool, draft] of editor.sources) {
    if (editor.renderer(tool) !== 'declaration') continue
    const { model, error, where } = inspectDeclaration(editor.game, draft)
    if (!error) continue
    const index = indexLines(draft.text)
    list.push({
      tool,
      error,
      label: editor.definition(tool).title,
      field: model ? '모델 선언' : '월드 선언',
      range: where
        ? [
            offsetFor(index, where.start) ?? where.start.offset,
            offsetFor(index, where.end) ?? where.end.offset,
          ]
        : undefined,
    })
  }
  for (const [tool, draft] of editor.properties) {
    const preview = editor.previewParameters(tool)
    if (!preview.ok)
      list.push({
        tool,
        error: preview.error,
        label: editor.definition(tool).title,
        field: Object.keys(draft.values)[0],
      })
  }
  if (editor.playback.error) {
    const console = editor.workspace.objects.find((t) => editor.renderer(t.id) === 'console')
    const runtime = editor.workspace.objects.find((t) => editor.renderer(t.id) === 'runtime-inspector')
    const target = console ?? runtime
    if (target)
      list.push({
        tool: target.id,
        error: editor.playback.error,
        label: '실행 사본',
        field: console ? '이벤트' : '플레이 시작',
      })
  }
  return list
}
