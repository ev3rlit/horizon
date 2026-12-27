import { useState, useReducer, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Trash2,
  Undo2,
  Redo2,
  PanelsTopLeft,
  PanelTop,
  TextCursorInput,
  ToggleLeft,
  SlidersHorizontal,
  RectangleHorizontal,
  MousePointerClick,
  Hash,
  Braces,
  Rows2,
  Columns2,
  Group,
  Ungroup,
  ListFilter,
  Plus,
} from 'lucide-react'
import { resolveBinding } from '../panels/interaction'
import { selectKit } from '../panels/library'
import { saveJSON } from './Review'
import { asIssue, type EngineIssue } from '../../../engine/src/result'
import { Composer, newDesign, palette, type Edit } from '../panels/composer'
import { type PanelDefinition } from '../panels/definition'
import { validateExample } from '../panels/candidates'
import { groups, type Control } from '../panels/controls'
import { registryFor, builtins } from '../model/registry'
import type { Editor } from '../model/editor'
import { Button, Modal } from './controls'
import { Failure } from './Failure'
import { PanelRows } from './ControlPanel'
import { InspectorPreview } from './Inspector'
import { Entry } from './GameFields'
import { ComposerProperties, inspectorKinds } from './ComposerProperties'
const icons = {
  number: Hash,
  text: TextCursorInput,
  toggle: ToggleLeft,
  select: ListFilter,
  slider: SlidersHorizontal,
  button: MousePointerClick,
  value: Braces,
  progress: RectangleHorizontal,
  row: Columns2,
  column: Rows2,
  tabs: PanelsTopLeft,
  panel: PanelTop,
}
const kinds = Object.keys(palette) as Control['kind'][]
type Props = { editor: Editor; base?: PanelDefinition; close: (saved?: PanelDefinition) => void }
function tree(rows: Control[]) {
  const seen = new Set<string>()
  const result: { row: Control; depth: number }[] = []
  function show(row: Control, depth: number) {
    if (seen.has(row.id)) return
    seen.add(row.id)
    result.push({ row, depth })
    rows.filter((c) => c.parent === row.id).forEach((child) => show(child, depth + 1))
  }
  rows.filter((r) => !r.parent).forEach((r) => show(r, 0))
  // Invalid parents stay selectable while repairing an unfinished draft.
  rows.forEach((r) => show(r, 0))
  return result
}
export function PanelComposer({ editor, base, close }: Props) {
  const inspector = base?.presentation === 'inspector'
  const registry = registryFor(editor.notes)
  const entities = editor.game.world.simulation?.game.entities.map((t) => t.id) ?? []
  const [entity, select] = useState(
    () => entities.find((name) => [...editor.entities.values()].includes(name)) ?? entities[0] ?? '',
  )
  const [fault, fail] = useState<EngineIssue>()
  const [confirm, ask] = useState(false)
  const [, paint] = useReducer((x) => x + 1, 0)
  const copyId = () => {
    let i = 1
    while (registry.all().some((r) => r.id === 'panel-' + i)) i++
    return 'panel-' + i
  }
  const canVersion = base && !builtins.some((p) => p.id === base.id)
  const version = base
    ? Math.max(
        ...registry
          .all()
          .filter((r) => r.id === base.id)
          .map((t) => t.version),
      ) + 1
    : 1
  const [c] = useState(() => {
    const design = newDesign(copyId(), base)
    if (base && canVersion) {
      Object.assign(design, { id: base.id, title: base.title, version })
      // Fork the local view of the source. The imported version and its
      // logical names remain available for a future export.
      for (const r of design.rows)
        if (r.binding) r.binding = resolveBinding(editor.notes, base, r.binding)
    }
    return new Composer(design, registry, (p) => validateExample(editor.game, entity, p))
  })
  const d = c.current
  const index = d.rows.findIndex((r) => r.id === c.selected)
  const picked = d.rows[index]
  const fields = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!inspector) return
    const list = fields.current
    const item = list?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (!list || !item) return
    const a = list.getBoundingClientRect()
    const b = item.getBoundingClientRect()
    if (b.bottom > a.bottom) list.scrollTop += b.bottom - a.bottom
    else if (b.top < a.top) list.scrollTop -= a.top - b.top
  }, [inspector, c.selected, index])
  const update = () => {
    editor.composing = c.canUndo
    fail(undefined)
    ask(false)
    paint()
    editor.notify()
  }
  const edit = (change: Edit) => {
    if (editor.busy) return
    c.edit(change)
    update()
  }
  const choose = (id: string) => {
    c.selected = id
    paint()
  }
  const finish = (panel?: PanelDefinition) => {
    editor.composing = false
    editor.notify()
    close(panel)
  }
  const back = () => {
    if (editor.busy) return
    if (c.canUndo) ask(true)
    else finish()
  }
  const save = async () => {
    if (!c.preview || !c.canSave || editor.busy) return
    const panel = c.preview
    const result = await editor.publishLibrary({ panels: [panel] })
    if (!result.ok) return fail(result.error)
    finish(panel)
  }
  const apply = (action: 'duplicate' | 'remove' | 'group' | 'previous' | 'next' | 'narrow' | 'wide') => {
    if (!picked) return
    if (inspector && (action === 'group' || action === 'narrow' || action === 'wide')) return
    if (
      inspector &&
      ((action === 'previous' && index === 0) || (action === 'next' && index === d.rows.length - 1))
    )
      return
    const id = picked.id
    if (action === 'group')
      edit(groups.has(picked.kind) ? { kind: 'ungroup', id } : { kind: 'wrap', id, type: 'row' })
    else if (action === 'previous' || action === 'next')
      edit({ kind: 'move', id, by: action === 'previous' ? -1 : 1 })
    else if (action === 'narrow' || action === 'wide')
      edit({
        kind: 'patch',
        id,
        values: {
          width: Math.min(12, Math.max(1, (picked.width ?? 12) + (action === 'wide' ? 1 : -1))),
        },
      })
    else edit({ kind: action, id })
  }
  const undo = () => {
    c.undo()
    update()
  }
  const redo = () => {
    c.redo()
    update()
  }
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const shortcut = e.ctrlKey || e.metaKey
    if (shortcut && e.code === 'KeyS') {
      e.preventDefault()
      e.stopPropagation()
      save()
      return
    }
    if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return
    if (shortcut && e.code === 'KeyZ') {
      e.preventDefault()
      e.shiftKey ? redo() : undo()
      return
    }
    const actions = {
      ArrowUp: 'previous',
      ArrowDown: 'next',
      ArrowLeft: 'narrow',
      ArrowRight: 'wide',
      KeyG: 'group',
      KeyD: 'duplicate',
    } as const
    const action =
      e.key === 'Delete' ? 'remove' : e.altKey ? actions[e.code as keyof typeof actions] : undefined
    if (action) {
      e.preventDefault()
      e.stopPropagation()
      apply(action)
    }
  }
  const preview = c.preview
  const problem = fault ?? c.error
  return (
    <Modal title="패널 제작" close={back}>
      <div
        className="panel-composer"
        data-presentation={base?.presentation}
        onKeyDown={keys}
        inert={editor.busy}
      >
        <header>
          <Entry
            name="패널 이름"
            value={d.title}
            set={(title) => edit({ kind: 'settings', values: { title } })}
          />
          <Entry
            name="패널 ID"
            fixed={!!canVersion && d.id === base?.id && d.version === version}
            value={d.id}
            set={(id) => edit({ kind: 'settings', values: { id } })}
          />
          {base && canVersion ? (
            <Entry
              name="저장 방식"
              value={d.version === version ? 'version' : 'copy'}
              options={[
                ['version', '새 버전 v' + version],
                ['copy', '새 ID로 복제'],
              ]}
              set={(s) =>
                edit({
                  kind: 'settings',
                  values: s === 'version' ? { id: base.id, version } : { id: copyId(), version: 1 },
                })
              }
            />
          ) : (
            !inspector && <small>v{d.version}</small>
          )}
          <div className="actions">
            <Button icon={Undo2} label="제작 실행 취소" onClick={undo} disabled={!c.canUndo} />
            <Button icon={Redo2} label="제작 다시 실행" onClick={redo} disabled={!c.canRedo} />
            <Button
              textOnly={inspector}
              icon={Check}
              label="패널 저장"
              text={inspector ? '저장' : '패널 저장'}
              className="primary"
              disabled={!c.canSave || editor.busy}
              onClick={save}
            />
          </div>
        </header>
        <div className="composer-body">
          <aside className="composer-tools">
            {!inspector && <strong>컨트롤</strong>}
            <div className="control-palette">
              {(inspector ? inspectorKinds : kinds).map((type) => (
                <Button
                  textOnly={inspector}
                  icon={icons[type]}
                  key={type}
                  label={palette[type] + ' 배치'}
                  text={palette[type]}
                  onClick={() => edit({ kind: 'add', type })}
                />
              ))}
            </div>
            {!inspector && (
              <div className="caption-row">
                <strong>구성 트리</strong>
                <small>{d.rows.length}개</small>
              </div>
            )}
            <div ref={fields} className="control-tree" role="group" aria-label="구성 트리">
              {tree(d.rows).map(({ row, depth }) => {
                const Icon = icons[row.kind]
                return (
                  <button
                    key={row.id}
                    type="button"
                    title={palette[row.kind] + ' · ' + row.id}
                    aria-pressed={c.selected === row.id}
                    aria-label={row.label + ' 선택'}
                    style={{ paddingLeft: 9 + Math.min(depth, 6) * 15 }}
                    onClick={() => choose(row.id)}
                  >
                    {!inspector && <Icon />}
                    <span>{row.label || row.id}</span>
                  </button>
                )
              })}
            </div>
            <nav className="control-actions" aria-label="요소 작업">
              <Button
                icon={ArrowUp}
                label="앞으로 이동"
                disabled={!picked || (inspector && index === 0)}
                onClick={() => apply('previous')}
              />
              <Button
                icon={ArrowDown}
                label="뒤로 이동"
                disabled={!picked || (inspector && index === d.rows.length - 1)}
                onClick={() => apply('next')}
              />
              <Button
                icon={Copy}
                label="요소 복제"
                disabled={!picked}
                onClick={() => apply('duplicate')}
              />
              {!inspector && (
                <Button
                  icon={picked && groups.has(picked.kind) ? Ungroup : Group}
                  label={picked && groups.has(picked.kind) ? '그룹 해제' : '행으로 그룹화'}
                  disabled={!picked}
                  onClick={() => apply('group')}
                />
              )}
              <Button
                icon={Trash2}
                label="요소 제거"
                disabled={!picked}
                onClick={() => apply('remove')}
              />
            </nav>
          </aside>
          <section className="composer-stage">
            {!inspector && (
              <div className="caption-row">
                <strong>미리보기</strong>
                <Entry
                  name="미리볼 엔티티"
                  options={entities}
                  value={entity}
                  set={(id) => {
                    select(id)
                    c.checkWith((p) => validateExample(editor.game, id, p))
                  }}
                />
              </div>
            )}
            <div className="preview-space">
              {preview && (
                <div
                  className="studio-panel author-panel sample-panel"
                  data-preview={preview.id}
                  style={{ width: preview.size[0], minHeight: Math.min(preview.size[1], 380) }}
                  onClick={(e) => {
                    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-control]')
                    if (item?.dataset.control && d.rows.some((r) => r.id === item.dataset.control))
                      choose(item.dataset.control)
                  }}
                >
                  <div className="preview-title">
                    {!inspector && <PanelTop />}
                    {preview.title}
                  </div>
                  {!inspector && !preview.parts.length && (
                    <div className="start-hint">
                      <Plus />
                      <span>왼쪽에서 컨트롤을 선택하세요.</span>
                    </div>
                  )}
                  {inspector ? (
                    <InspectorPreview editor={editor} def={preview} highlight={c.selected} />
                  ) : (
                    <PanelRows
                      editor={editor}
                      id=""
                      def={preview}
                      preview={{
                        entity,
                        highlight: c.selected,
                        feature: editor.game.world.architecture.features[0]?.id,
                      }}
                    />
                  )}
                </div>
              )}
            </div>
            {!inspector && <small>미리보기에서는 게임을 변경할 수 없습니다.</small>}
          </section>
          <ComposerProperties {...{ editor, composer: c, entity, edit }} />
        </div>
        <footer>
          {confirm ? (
            <div className="caption-row">
              <b>저장하지 않은 패널을 버릴까요?</b>
              <Button
                textOnly={inspector}
                icon={Undo2}
                label="계속 제작"
                text="계속 제작"
                onClick={() => ask(false)}
              />
              <Button
                textOnly={inspector}
                label="제작 취소"
                icon={Trash2}
                text="버리기"
                onClick={() => finish()}
              />
            </div>
          ) : problem || editor.libraryNotice ? (
            <>
              {problem ? (
                <Failure error={problem} />
              ) : (
                <small role="status">{editor.libraryNotice}</small>
              )}
              {(fault || editor.libraryNotice) && c.canSave && c.preview && editor.writeLibrary ? (
                <Button
                  textOnly={inspector}
                  label="제작본 내보내기"
                  text="제작본 내보내기"
                  icon={Copy}
                  onClick={() => {
                    const panel = c.preview!
                    const definitions = [
                      ...(editor.notes.definitions ?? []).filter(
                        (p) => p.id !== panel.id || p.version !== panel.version,
                      ),
                      panel,
                    ]
                    try {
                      saveJSON(
                        selectKit({ definitions }, 'panel:' + panel.id + '@' + panel.version),
                        panel.id + '.library.json',
                      )
                    } catch (error) {
                      fail(asIssue(error, 'validation', 'panel.export'))
                    }
                  }}
                />
              ) : (
                !inspector && problem && <small>마지막 유효한 미리보기를 표시합니다.</small>
              )}
            </>
          ) : c.incomplete ? (
            <small>{c.incomplete.label}의 연결을 지정하세요.</small>
          ) : (
            !inspector && (
              <small>
                구성 트리에서 Alt + ↑ ↓ 순서 변경 · Alt + ← → 너비 변경 · Alt + D 복제 · Alt + G 그룹 ·
                Delete 제거
              </small>
            )
          )}
        </footer>
      </div>
    </Modal>
  )
}
