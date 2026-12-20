import { attempt, EngineFault } from '../../../../src/engine/result'
import type { Editor } from '../model/editor'
import { reject } from '../model/edit'
import { entityTarget } from './game-tools'
import { type Control, type Binding, readField, fieldInfo } from './controls'
import type { DefinitionRef, Mapping } from './definition'

export function symbol(b: Binding) {
  if (b.source === 'event' && b.field) return 'event.' + b.field
  if (b.component) return 'component.' + b.component
}
export function resolveBinding(notes: { mappings?: Mapping[] }, def: DefinitionRef, b: Binding) {
  const map = notes.mappings?.find((m) => m.panel.id === def.id && m.panel.version === def.version)
  const key = symbol(b)
  if (!key || !map || !Object.hasOwn(map.symbols, key)) return b
  return b.component ? { ...b, component: map.symbols[key] } : { ...b, field: map.symbols[key] }
}
export function readControl(
  editor: Editor,
  id: string,
  def: DefinitionRef,
  row: Control,
  preview?: { entity?: string; feature?: string },
) {
  if (!row.binding) reject('control.unbound', [row.id], '연결을 지정하세요.')
  const b = resolveBinding(editor.notes, def, row.binding)
  const runtime = b.source === 'runtime'
  const run = editor.playback
  const source = runtime && run.baseline ? run.baseline : editor.game
  const target =
    b.source === 'feature'
      ? preview
        ? preview.feature
        : editor.target(id)
      : b.input
        ? preview
          ? preview.entity
          : entityTarget(editor, id, b.input)
        : undefined
  const info = fieldInfo(
    source,
    b,
    target,
    runtime && run.baseline ? (e, f, path) => run.value(e, f, path) : undefined,
  )
  return { info, value: readField(row, info), target, binding: b }
}
// Preview never reaches the runtime, even if called outside React.
export function runButton(
  editor: Editor,
  id: string,
  def: DefinitionRef,
  row: Control,
  preview = false,
) {
  return attempt(
    () => {
      if (preview || editor.leaving)
        reject('control.preview', [row.id], '미리보기에서는 명령을 실행하지 않습니다.')
      if (row.kind !== 'button' || !row.binding)
        reject('control.command', [row.id], '버튼과 명령을 확인하세요.')
      const b = resolveBinding(editor.notes, def, row.binding)
      const entity = b.input && entityTarget(editor, id, b.input)
      if (b.source !== 'restart' && (b.source !== 'event' || !b.field || !entity))
        reject('control.command', [row.id], '엔티티와 이벤트를 연결하세요.')
      const result = editor.playback.command(
        editor.game,
        b.source === 'restart'
          ? { kind: 'restart' }
          : { kind: 'send', entity, event: b.field, value: b.payload ?? 1 },
      )
      if (!result.ok) throw new EngineFault(result.error)
      return result.value
    },
    'validation',
    'control.command',
  )
}
