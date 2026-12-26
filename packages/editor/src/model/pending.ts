import { declarationSource } from '../../../engine/src/authoring'
import { readDeclaration, worldInput } from './declaration'
import { ruleSchema } from '../../../engine/src/composition/schema'
import { sameData } from '../../../engine/src/declarations'
import { EngineFault } from '../../../engine/src/result'
import type { CopyDraft, ParameterDraft, Draft, Editor, SourceDraft } from './editor'
import { parameters, type Parameter } from './parameters'
import { positionChange } from './position'
import { bindSignals } from './signals'
import { planWorld, reject, type WorldCommand } from './edit'

const number = (input: string) => (input.trim() ? Number(input) : NaN)
export const fieldChange = (d: Draft) => ({ ...d.field, value: number(d.text) })
export function copyChanges({ id, as, document, revision, offset }: CopyDraft): WorldCommand[] {
  return [
    { kind: 'copyFeature', document, revision, id, as: as.trim() },
    { kind: 'translate', document, revision, id: as.trim(), by: [number(offset), 0, 0], unit: 'm' },
  ]
}
export function parameterChanges({ document, revision, values }: ParameterDraft): WorldCommand[] {
  return (Object.keys(values) as Parameter[]).map((path) => {
    const { unit, type } = parameters[path]
    const raw = values[path]!.trim()
    return {
      kind: 'parameter',
      document,
      revision,
      path,
      unit,
      value: type === 'color' ? raw : number(raw),
    }
  })
}

function sourceChange(editor: Editor, id: string, source: SourceDraft): WorldCommand {
  const { document, revision, context, text, format } = source
  const base = { document, revision }
  if (context?.kind === 'ui')
    reject('ui.unsaved', [id], '게임 UI는 별도 선언입니다. 도구에서 먼저 저장하거나 취소하세요.')
  if (context?.kind === 'lens')
    return { ...base, kind: 'keyframe', at: context.at, pose: { ...context.pose, fov: number(text) } }
  if (editor.kind(id) === 'signals') {
    const result = bindSignals({ ...editor.game, ...base }, text)
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  }
  const parsed =
    context?.kind !== 'rule' && editor.kind(id) === 'declaration'
      ? worldInput(readDeclaration(text, format))
      : declarationSource(text, format).read()
  if (!parsed.ok) throw new EngineFault(parsed.error)
  if (context?.kind === 'rule')
    return {
      ...base,
      kind: 'rule',
      owner: context.owner,
      rule: context.rule,
      value: ruleSchema.parse(parsed.value),
    }
  if (editor.kind(id) !== 'declaration')
    reject('draft.pending', [id], '도구에서 먼저 입력을 적용하세요.')
  return { ...base, kind: 'replace', world: parsed.value }
}

function target(change: WorldCommand) {
  switch (change.kind) {
    case 'field':
      return ['feature', change.id, change.property]
    case 'translate':
      return ['position', change.id]
    case 'parameter':
      return ['parameter', change.path]
    case 'copyFeature':
      return ['feature', change.as]
    case 'keyframe':
      return ['key', change.at]
    case 'rule':
      return ['rule', change.owner, change.rule]
    default:
      return [change.kind]
  }
}

// A world save may only apply inputs with a complete world command.
export function localDraft(editor: Editor) {
  if (editor.composing)
    return {
      code: 'composer.pending',
      path: ['composer'],
      message: '패널 제작 화면에서 먼저 패널을 저장하거나 제작을 취소하세요.',
    }
  if (editor.unsavedWidgets)
    return { code: 'ui.unsaved', path: [], message: '게임 UI 선언을 해당 도구에서 별도로 저장하세요.' }
  if (editor.settings.size)
    return {
      code: 'settings.pending',
      path: ['objects', editor.settings.keys().next().value!],
      message: '패널 속성 변경을 먼저 적용하거나 취소하세요. 변경한 설정은 배치에 저장됩니다.',
    }
  if (editor.forms.size)
    return {
      code: 'draft.pending',
      path: ['objects', editor.forms.keys().next().value!],
      message: '게임 편집 폼에서 미리보기를 확인하고 적용하거나 취소하세요.',
    }
}

// All tools name the same input revision. Never let their iteration order
// decide which value wins when two drafts address the same property.
export function pendingPlan(editor: Editor) {
  const blocked = localDraft(editor)
  if (blocked) reject(blocked.code, blocked.path, blocked.message)
  if (!editor.pendingCount) return editor.game
  const commands = [
    ...Array.from(editor.drafts.values(), fieldChange),
    ...Array.from(editor.motions.values(), positionChange),
    ...Array.from(editor.properties.values()).flatMap(parameterChanges),
    ...Array.from(editor.copies.values()).flatMap(copyChanges),
    ...Array.from(editor.sources, ([id, source]) => sourceChange(editor, id, source)),
  ]
  const seen = new Set<string>()
  for (const command of commands) {
    const key = JSON.stringify(target(command))
    if (seen.has(key) || (command.kind === 'replace' && commands.length > 1))
      reject(
        'draft.overlap',
        target(command),
        '같은 대상을 편집하는 초안이 여러 개입니다. 각 도구에서 적용할 값을 선택하세요.',
      )
    seen.add(key)
  }
  const plan = planWorld(editor.game, commands)
  if (!plan.ok) throw new EngineFault(plan.error)
  return sameData(plan.value.world, editor.game.world) ? editor.game : plan.value
}
