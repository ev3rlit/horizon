import { useLayoutEffect, useRef, useState } from 'react'
import {
  Blend,
  Activity,
  Clapperboard,
  CodeXml,
  Gamepad2,
  GitBranch,
  ListTree,
  MountainSnow,
  Network,
  Palette,
  PanelsTopLeft,
  Plus,
  type LucideIcon,
} from 'lucide-react'
import { catalog, newId, type Kind } from '../model/registry'
import { Hierarchy, Properties } from './Properties'
import { IndependentPlay, GameUI } from './Play'
import type { Sessions } from '../host/sessions'
import { Profiler, Timeline, Rules } from './Special'
import { Declaration, Signals } from './Sources'
import {
  GripVertical,
  Pin,
  Crosshair,
  SlidersHorizontal,
  Box,
  Maximize,
  Minimize2,
  MoreHorizontal,
  Copy,
  X,
  Trash2,
  Layers,
  PanelLeft,
  ArrowUpFromLine,
} from 'lucide-react'
import type { Editor } from '../model/editor'
import type { Scene } from '../host/scene'
import type { Tool, Side } from '../model/workspace'
import { describeTransfer } from './transfer'
import { allSheets, deckOf, pageFor, scopeOf } from '../model/canvases'
import { dockNames, floating } from '../model/docking'
import { Button, Modal } from './controls'
import { Inspector } from './Inspector'
import { Viewport, focusFeature } from './Viewport'

const icons: Record<Kind, LucideIcon> = {
  viewport: Box,
  inspector: SlidersHorizontal,
  hierarchy: ListTree,
  assets: Palette,
  declaration: CodeXml,
  signals: Network,
  play: Gamepad2,
  terrain: MountainSnow,
  shader: Blend,
  timeline: Clapperboard,
  rules: GitBranch,
  ui: PanelsTopLeft,
  profiler: Activity,
}
const panels = {
  profiler: Profiler,
  timeline: Timeline,
  rules: Rules,
  shader: Properties,
  hierarchy: Hierarchy,
  assets: Properties,
  terrain: Properties,
  declaration: Declaration,
  signals: Signals,
}
export function AddTool({ add, close }: { add: (kind: Kind, tab: boolean) => void; close: () => void }) {
  const [search, find] = useState('')
  const [tab, openTab] = useState(false)
  const keys = Object.keys(catalog) as Kind[]
  const filtered = keys.filter((kind) =>
    (catalog[kind].title + ' ' + kind).toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <Modal title="도구 추가" close={close}>
      <form
        className="tool-picker"
        onSubmit={(e) => {
          e.preventDefault()
          if (filtered.length) add(filtered[0], tab)
        }}
      >
        <input
          type="search"
          className="line-edit"
          aria-label="도구 종류"
          placeholder="이름으로 찾기"
          autoFocus
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        <nav className="open-in" aria-label="도구를 열 위치">
          <button type="button" aria-pressed={!tab} onClick={() => openTab(false)}>
            현재 탭에 추가
          </button>
          <button type="button" aria-pressed={tab} onClick={() => openTab(true)}>
            새 탭에서 열기
          </button>
        </nav>
        <div>
          {filtered.map((kind) => {
            const Icon = icons[kind]
            const { title } = catalog[kind]
            return (
              <button
                key={kind}
                className="row"
                type="button"
                aria-label={title + ' 추가'}
                onClick={() => add(kind, tab)}
              >
                <Icon />
                {title}
                <Plus />
              </button>
            )
          })}
        </div>
        {!filtered.length && <small>일치하는 도구가 없습니다.</small>}
      </form>
    </Modal>
  )
}

export function toolTitle(tool: Tool, editor: Editor) {
  const kind = editor.kind(tool.id)
  if (kind !== 'inspector') return catalog[kind].title
  return tool.kind === 'viewport'
    ? '월드 뷰포트'
    : tool.target.kind === 'feature'
      ? tool.target.id
      : '선택 추적'
}
type Props = {
  editor: Editor
  scene: Scene
  sessions: Sessions
  tool: Tool
  full: boolean
  maximize: () => void
  options: () => void
}
export function ToolPanel({ editor, scene, sessions, tool, full, maximize, options }: Props) {
  const id = tool.id
  const kind = editor.kind(id)
  const Head = icons[kind]
  const Panel = panels[kind as keyof typeof panels]
  const root = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const container = root.current!
    const restore = () =>
      container.querySelectorAll<HTMLElement>('.studio-panel,.inspector-body').forEach((el) => {
        const scroll = editor.scroll.get(id)
        if (scroll) {
          el.scrollTop = scroll[0]
          el.scrollLeft = scroll[1]
        }
      })
    restore()
    const save = (event: Event) => {
      const el = event.target
      if (el instanceof HTMLElement && el.matches('.studio-panel,.inspector-body'))
        editor.scroll.set(id, [el.scrollTop, el.scrollLeft])
    }
    container.addEventListener('scroll', save, true)
    return () => container.removeEventListener('scroll', save, true)
  }, [editor, id, kind])
  const view = tool.kind === 'viewport'
  const pinned = !view && tool.target.kind === 'feature'
  const owner = kind === 'inspector' ? pageFor(editor, id) : undefined
  const firstView = owner
    ? scopeOf(editor, owner.id).objects.find(
        (t) => t.kind === 'viewport' && editor.kind(t.id) === 'viewport',
      )
    : undefined
  const scope = firstView?.kind === 'viewport' ? firstView.selectionScope : undefined
  const target = editor.target(id)
  const pin = () => {
    if (!view && target && scope && owner)
      editor.layout(
        [
          {
            kind: 'target',
            id,
            target: pinned ? { kind: 'selection', scope } : { kind: 'feature', id: target },
          },
        ],
        owner.id,
      )
  }
  return (
    <section
      ref={root}
      data-kind={kind}
      className={'tool ' + (view ? 'viewport' : pinned ? 'pinned' : 'following')}
      data-tool={id}
      aria-label={toolTitle(tool, editor) + ' · ' + id}
    >
      <div className="tool-heading">
        <div
          data-move
          className="handle"
          onDoubleClick={maximize}
          title="드래그로 이동 · Shift 드래그로 도킹 · 두 번 클릭으로 확대"
        >
          <GripVertical />
          <Head />
          <strong>{catalog[kind].title}</strong>
        </div>
        {kind === 'inspector' && (
          <Button
            className="binding"
            icon={pinned ? Pin : Crosshair}
            text={pinned ? '고정' : '선택 추적'}
            label={pinned ? '고정 해제' : '현재 대상 고정'}
            disabled={!scope || !target}
            onClick={pin}
          />
        )}
        <Button
          icon={full ? Minimize2 : Maximize}
          label={full ? '전체 화면 닫기' : '전체 화면'}
          onClick={maximize}
        />
        <Button icon={MoreHorizontal} label="도구 메뉴" onClick={options} />
      </div>
      {kind === 'play' ? (
        <IndependentPlay {...{ editor, tool, sessions }} />
      ) : kind === 'ui' ? (
        <GameUI {...{ editor, tool, sessions }} />
      ) : Panel ? (
        <Panel {...{ editor, id, scene }} />
      ) : view ? (
        <Viewport {...{ editor, scene, tool }} />
      ) : (
        <Inspector {...{ editor, id }} focus={(feature) => focusFeature(editor, scene, id, feature)} />
      )}
    </section>
  )
}

export function ToolMenu({
  editor,
  tool,
  close,
  reframe,
}: {
  editor: Editor
  tool: Tool
  close: () => void
  reframe: (id?: string) => void
}) {
  const { id } = tool
  const target = editor.target(id)
  const page = pageFor(editor, id)
  const local = scopeOf(editor, page.id)
  const others = local.objects.filter((t) => t.id !== id)
  const [to, setTo] = useState(others[0]?.id ?? '')
  const [confirm, setConfirm] = useState(false)
  const choices = allSheets(deckOf(editor)).filter((t) => t.id !== page.id)
  const [destination, setDestination] = useState(choices[0]?.id ?? '')
  const detach = describeTransfer(editor, id)
  const transfer = describeTransfer(editor, id, destination || undefined)
  const place = ({ command }: ReturnType<typeof describeTransfer>) => {
    if (editor.tab(command).ok) {
      const next = editor.activeTab.layout
      reframe('ref' in next ? next.ref : id)
    }
    close()
  }
  const move = (side: Side) => {
    if (editor.layout([{ kind: 'dock', id, to, side }], page.id).ok) reframe(to)
    close()
  }
  const kind = editor.kind(id)
  const size = catalog[kind].size
  return (
    <Modal title={toolTitle(tool, editor) + ' · ' + id} close={close}>
      <div className="modal-content">
        {others.length > 0 && (
          <>
            <label className="menu-field">
              도킹 기준
              <select aria-label="도킹 기준" value={to} onChange={(e) => setTo(e.target.value)}>
                {others.map((t) => (
                  <option key={t.id} value={t.id}>
                    {toolTitle(t, editor)} · {t.id}
                  </option>
                ))}
              </select>
            </label>
            <div className="dock-options">
              {(['left', 'right', 'top', 'bottom', 'tab'] as const).map((s) => {
                const text = dockNames[s]
                return (
                  <Button
                    key={s}
                    className={'dock-' + s}
                    label={text + '에 도킹'}
                    text={text}
                    icon={s === 'tab' ? Layers : PanelLeft}
                    onClick={() => move(s)}
                  />
                )
              })}
            </div>
            <Button
              label="캔버스로 분리"
              text="캔버스로 분리"
              icon={ArrowUpFromLine}
              onClick={() => {
                if (editor.layout(floating(local, id, size), page.id).ok) reframe(id)
                close()
              }}
            />
          </>
        )}
        {!('ref' in page.layout) && (
          <Button
            label="도구 탭으로 분리"
            text={'도구 탭으로 분리' + (detach.binding ? ' · ' + detach.binding : '')}
            icon={PanelsTopLeft}
            onClick={() => place(detach)}
          />
        )}
        <Button
          label="새 탭으로 복제"
          text={'새 탭으로 복제' + (detach.binding ? ' · ' + detach.binding : '')}
          icon={Copy}
          onClick={() => place(describeTransfer(editor, id, undefined, undefined, true))}
        />
        {choices.length > 0 && (
          <>
            <label className="menu-field">
              이동할 탭
              <select
                aria-label="이동할 탭"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              >
                {choices.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            <Button
              label="선택한 탭에 넣기"
              text={'선택한 탭에 넣기' + (transfer.binding ? ' · ' + transfer.binding : '')}
              icon={PanelLeft}
              onClick={() => place(transfer)}
            />
          </>
        )}
        <Button
          label="도구 복제"
          text="도구 복제"
          icon={Copy}
          onClick={() => {
            editor.layout([{ kind: 'duplicate', id, as: newId(editor.workspace, kind) }], page.id)
            close()
          }}
        />
        <Button
          label="도구 닫기"
          text="도구 닫기"
          icon={X}
          disabled={!others.length}
          onClick={() => {
            if (editor.layout([{ kind: 'close', id }], page.id).ok) reframe()
            close()
          }}
        />
        {(kind === 'inspector' || kind === 'hierarchy') &&
          target &&
          editor.game.world.architecture.features.some((f) => f.id === target) && (
            <Button
              label={confirm ? '삭제 확정' : '구조물 삭제'}
              className="danger"
              icon={Trash2}
              text={confirm ? target + ' 삭제 확정' : target + ' 구조물 삭제'}
              onClick={() => {
                if (!confirm) return setConfirm(true)
                void editor.edit([
                  {
                    kind: 'remove',
                    document: tool.document,
                    id: target,
                    revision: editor.game.revision,
                  },
                ])
                close()
              }}
            />
          )}
      </div>
    </Modal>
  )
}
