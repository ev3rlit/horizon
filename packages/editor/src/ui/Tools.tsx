import { useLayoutEffect, useRef, useState } from 'react'
import {
  PencilLine,
  Languages,
  Terminal,
  Bug,
  ListChecks,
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
  type LucideIcon,
} from 'lucide-react'
import { PanelComposer } from './PanelComposer'
import { ContextPanel } from './ContextPanel'
import { PlanReview } from './PlanReview'
import { featurePort, usesGenericControls, type PanelDefinition } from '../panels/definition'
import { nameOf } from '../panels/recipes'
import { replaceMember } from '../panels/sheets'
import { savePackage } from '../model/package'
import { registryFor, newId, type Kind } from '../model/registry'
import { Hierarchy, Properties } from './Properties'
import { IndependentPlay, UIPanel } from './Play'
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
import { GameHierarchy, ComponentPanel, RuleEditor } from './GamePanels'
import { ExecutionTrace, ExecutionMetrics, RuleGraph } from './Execution'
import { RuntimeInspector, GameConsole, Problems } from './DebugPanels'
import { ControlPanel } from './ControlPanel'
import { Inspector } from './Inspector'
import { Viewport, focusFeature } from './Viewport'

const icons: Record<Kind, LucideIcon> = {
  'plan-review': ListChecks,
  'reactive-context': Languages,
  'rule-graph': Network,
  'execution-trace': GitBranch,
  'execution-metrics': Activity,
  'runtime-inspector': Bug,
  console: Terminal,
  problems: ListChecks,
  'game-hierarchy': ListTree,
  'entity-inspector': SlidersHorizontal,
  'component-editor': Box,
  'rule-editor': GitBranch,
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
type RenderProps = Pick<Props, 'editor' | 'scene' | 'sessions' | 'tool' | 'reveal'> & { id: string }
const panels: Record<string, React.ComponentType<RenderProps>> = {
  'plan-review': PlanReview,
  'reactive-context': ContextPanel,
  inspector: ({ editor, id, scene }) => (
    <Inspector {...{ editor, id }} focus={(feature) => focusFeature(editor, scene, id, feature)} />
  ),
  viewport: ({ editor, scene, tool }) =>
    tool.kind === 'viewport' ? <Viewport {...{ editor, scene, tool }} /> : null,
  play: IndependentPlay,
  ui: UIPanel,
  controls: ControlPanel,
  'rule-graph': RuleGraph,
  'execution-trace': ExecutionTrace,
  'execution-metrics': ExecutionMetrics,
  'runtime-inspector': RuntimeInspector,
  console: GameConsole,
  problems: Problems,
  'game-hierarchy': GameHierarchy,
  'entity-inspector': ComponentPanel,
  'component-editor': ComponentPanel,
  'rule-editor': RuleEditor,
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
export function AddTool({
  editor,
  add,
  close,
}: {
  editor: Editor
  add: (kind: Kind, tab: boolean, version: number) => void
  close: () => void
}) {
  const [search, find] = useState('')
  const [source, compose] = useState<PanelDefinition | null>()
  const [saved, mark] = useState<PanelDefinition>()
  const [tab, openTab] = useState(false)
  const filtered = registryFor(editor.notes)
    .all()
    .filter(({ id, title }) => (title + ' ' + id).toLowerCase().includes(search.trim().toLowerCase()))
  if (source !== undefined)
    return (
      <PanelComposer
        editor={editor}
        base={source ?? undefined}
        close={(result) => {
          compose(undefined)
          if (result) {
            mark(result)
            find(result.id)
          }
        }}
      />
    )
  return (
    <Modal title="도구 추가" close={close}>
      <form
        className="tool-picker"
        onSubmit={(e) => {
          e.preventDefault()
          if (filtered.length) add(filtered[0].id, tab, filtered[0].version)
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
        <Button
          label="새 패널 만들기"
          className="new-panel"
          textOnly
          icon={PencilLine}
          text="새 패널 만들기"
          onClick={() => compose(null)}
        />
        {saved && (
          <small role="status">
            {saved.title} v{saved.version} 저장됨
          </small>
        )}
        <div>
          {filtered.map((def) => {
            const { id: kind, title, renderer, version } = def
            const versioned = renderer === 'controls' && kind !== 'inspector'
            return (
              <section className="tool-choice" key={kind + '@' + version}>
                <button
                  className="row"
                  type="button"
                  aria-label={title + (versioned ? ' v' + version : '') + ' 추가'}
                  onClick={() => add(kind, tab, version)}
                >
                  <span>
                    {title}
                    {versioned ? ' · v' + version : ''}
                  </span>
                </button>
                {usesGenericControls(def) && (
                  <Button
                    label={title + ' v' + version + ' 제작 열기'}
                    icon={PencilLine}
                    onClick={() => compose(def)}
                  />
                )}
              </section>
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
  if (kind !== 'inspector') return editor.definition(tool.id).title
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
  reveal: (id: string) => void
  maximize: () => void
  options: () => void
}
export function ToolPanel({ editor, scene, sessions, tool, full, maximize, options, reveal }: Props) {
  const id = tool.id
  const kind = editor.kind(id)
  const definition = editor.definition(id)
  const Head = icons[definition.renderer] ?? PanelsTopLeft
  const inspector = definition.presentation === 'inspector'
  const Panel = panels[inspector ? 'inspector' : definition.renderer]
  const custom = editor.projectTools?.resolve(definition)
  const projectProps = {
    id,
    properties: editor.propertiesOf(id),
    configure: (values: ReturnType<Editor['propertiesOf']>) => {
      if (editor.definition(id) === definition) editor.configurePanel(id, values)
    },
  }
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
  const bound =
    inspector &&
    !!editor.notes.bindings?.some((w) => w.to.tool === id && w.to.port === featurePort(definition))
  const owner = inspector && !bound ? pageFor(editor, id) : undefined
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
      data-inspector={inspector || undefined}
      data-version={definition.version}
      onFocusCapture={(event) => {
        const field = event.target.getAttribute('aria-label')
        if (field) editor.instances.focus.set(id, field)
      }}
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
          {!inspector && (
            <>
              <GripVertical />
              <Head />
            </>
          )}
          <strong>{definition.title}</strong>
        </div>
        {custom?.actions && <custom.actions {...projectProps} />}
        {inspector && (
          <Button
            className="binding"
            icon={pinned ? Pin : Crosshair}
            aria-pressed={pinned}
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
      {custom ? (
        <custom.component key={nameOf(definition)} {...projectProps} />
      ) : (
        <Panel key={nameOf(definition)} {...{ editor, scene, sessions, tool, id, reveal }} />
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
  const [replacement, replace] = useState('')
  const choicesForSlot = registryFor(editor.notes)
    .all()
    .filter((p) => nameOf(p) !== nameOf(editor.definition(id)))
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
  const { size, presentation } = editor.definition(id)
  const inspector = presentation === 'inspector'
  return (
    <Modal title={toolTitle(tool, editor) + ' · ' + id} close={close}>
      <div className="modal-content" data-inspector={inspector || undefined}>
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
                    textOnly={inspector}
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
              textOnly={inspector}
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
            textOnly={inspector}
            label="도구 탭으로 분리"
            text={'도구 탭으로 분리' + (detach.binding ? ' · ' + detach.binding : '')}
            icon={PanelsTopLeft}
            onClick={() => place(detach)}
          />
        )}
        <Button
          textOnly={inspector}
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
              textOnly={inspector}
              label="선택한 탭에 넣기"
              text={'선택한 탭에 넣기' + (transfer.binding ? ' · ' + transfer.binding : '')}
              icon={PanelLeft}
              onClick={() => place(transfer)}
            />
          </>
        )}
        <Button
          textOnly={inspector}
          label="도구 복제"
          text="도구 복제"
          icon={Copy}
          onClick={() => {
            editor.layout([{ kind: 'duplicate', id, as: newId(editor.workspace, kind) }], page.id)
            close()
          }}
        />
        <details className="replace-panel">
          <summary>패널 교체</summary>
          <select aria-label="교체할 패널" value={replacement} onChange={(e) => replace(e.target.value)}>
            <option value="">패널을 선택하세요</option>
            {choicesForSlot.map((panel) => (
              <option key={nameOf(panel)} value={nameOf(panel)}>
                {panel.title} · v{panel.version}
              </option>
            ))}
          </select>
          <small>교체하면 설정과 선택 연결이 초기화됩니다.</small>
          <Button
            textOnly={inspector}
            icon={PanelsTopLeft}
            label="패널 교체 적용"
            text="교체"
            disabled={!replacement}
            onClick={() => {
              try {
                const next = choicesForSlot.find((p) => nameOf(p) === replacement)!
                if (editor.openLayout(savePackage(replaceMember(editor, id, next))).ok) reframe(id)
              } catch (error) {
                editor.report(error)
              }
              close()
            }}
          />
        </details>
        <Button
          textOnly={inspector}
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
              textOnly={inspector}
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
