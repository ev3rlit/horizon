import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  Search,
  Columns2,
  Copy,
  Ellipsis,
  Grid2x2,
  Maximize2,
  Maximize,
  Minimize,
  PanelTop,
  PanelsTopLeft,
  Pencil,
  Plus,
  Rows2,
  X,
  ArrowLeftToLine,
  ArrowRightToLine,
} from 'lucide-react'
import {
  allGroups,
  allSheets,
  deckOf,
  displayDeck,
  type Deck,
  type Group,
  type GroupView,
  type Sheet,
  type TabCommand,
  type TabPlacement,
} from '../model/canvases'
import { splitCommand } from '../model/palette'
import { dockNames, dockZone, type Bounds } from '../model/docking'
import type { Editor } from '../model/editor'
import { refs, type Pair } from '../model/workspace'
import { Button, Divider, Modal } from './controls'
import { insertionAt, useTabScroll } from './tabScroll'

// A new group can remount the strip. Restore keyboard focus after React
// has attached the destination, unless the user already entered a field.
export function focusSheet(id: string) {
  requestAnimationFrame(() => {
    if (
      document.querySelector('dialog[open]') ||
      document.activeElement?.matches('input,textarea,select,[contenteditable]')
    )
      return
    const tab = document.getElementById('sheet-tab-' + id)
    if (tab?.getAttribute('aria-selected') === 'true') tab.focus({ preventScroll: true })
  })
}

type Props = {
  editor: Editor
  mode: GroupView
  search: () => void
  toggleGroup: (id: string) => void
  fit: (id: string) => void
  reset: (id: string) => void
  resize: (id: string, size: Pair) => void
  children: (sheet: Sheet) => ReactNode
}
type Drag = { id: string; over?: string; side?: TabPlacement; box?: Bounds }
type Context = Props & {
  tabFocus: RefObject<HTMLButtonElement | null>
  tree: Deck
  focused: string
  drag?: Drag
  setDrag: (value?: Drag) => void
  act: (command: TabCommand) => boolean
}

export function CanvasGroups(props: Props) {
  const { editor, mode } = props
  const [drag, setDrag] = useState<Drag>()
  const tabFocus = useRef<HTMLButtonElement | null>(null)
  const tree = deckOf(editor)
  const focused = editor.activeTab.id
  const root = displayDeck(tree, focused, mode)
  const act = (cmd: TabCommand) => {
    setDrag(undefined)
    const result = editor.tab(cmd)
    if (result.ok && cmd.kind === 'new') props.reset(editor.activeTab.id)
    if (result.ok && ['close', 'join', 'move', 'new'].includes(cmd.kind)) focusSheet(editor.activeTab.id)
    return result.ok
  }
  // Switching between one compact strip and independent groups replaces
  // the focused DOM element. Retain focus by stable page ID across the swap.
  useLayoutEffect(() => {
    const last = tabFocus.current
    if (!last || last.isConnected) return
    tabFocus.current = null
    if (document.activeElement === document.body && last.dataset.sheet === focused)
      document.getElementById('sheet-tab-' + focused)?.focus({ preventScroll: true })
  })
  const ctx = { ...props, tree, focused, drag, setDrag, act, tabFocus }
  return <Branch node={root} path={[]} ctx={ctx} />
}
function Branch({ node, path, ctx }: { node: Deck; path: (0 | 1)[]; ctx: Context }) {
  if (node.kind === 'tabs') return <Strip group={node} ctx={ctx} />
  return (
    <div
      className={'split canvas-split ' + node.axis}
      style={{ '--ratio': node.ratio * 100 + '%' } as CSSProperties}
    >
      <Branch node={node.children[0]} path={[...path, 0]} ctx={ctx} />
      <Divider
        label="캔버스 그룹 분할 비율"
        axis={node.axis}
        ratio={node.ratio}
        set={(ratio) => ctx.act({ kind: 'ratio', ratio, id: ctx.focused, path })}
      />
      <Branch node={node.children[1]} path={[...path, 1]} ctx={ctx} />
    </div>
  )
}

function Strip({ group, ctx }: { group: Group; ctx: Context }) {
  const { act, tree, focused, editor, drag, setDrag, resize, mode } = ctx
  const condensed = mode === 'compact'
  const maximized = mode === 'maximized'
  const sheet = group.children[group.active]
  const { id, title } = sheet
  const [menu, setMenu] = useState(false)
  const [editing, edit] = useState<string>()
  const bar = useRef<HTMLDivElement>(null)
  const dragging = !!drag
  const scroll = useTabScroll(bar, dragging, (slot) => {
    if (drag && (drag.over !== slot.over || drag.side !== slot.side || drag.box))
      setDrag({ id: drag.id, ...slot })
  })
  const surface = useRef<HTMLDivElement>(null)
  const active = id === focused
  const multi = allSheets(tree).length > 1
  const grouped = tree.kind === 'split'
  const toggleLabel = maximized ? '그룹 복원' : '그룹 최대화'
  const groups = maximized ? allGroups(tree) : []
  const indicator = maximized ? '그룹 ' + (groups.indexOf(group) + 1) + ' / ' + groups.length : undefined
  const toggle = () => {
    setMenu(false)
    ctx.toggleGroup(id)
  }
  const choose = (target: string) => {
    if (target === id) editor.focusTab(target)
    else act({ kind: 'select', id: target })
  }
  const neighbor = group.children[group.active + 1] ?? group.children[group.active - 1]
  const split = (side: 'right' | 'bottom') => act(splitCommand(editor, id, side))
  const rename = (target: string) => {
    setMenu(false)
    choose(target)
    edit(target)
  }
  const finish = (name: string) => {
    edit(undefined)
    if (name.trim() && name.trim() !== title) act({ kind: 'rename', id, title: name })
  }
  useLayoutEffect(() => {
    const element = surface.current!
    const read = () => resize(id, [element.clientWidth, element.clientHeight])
    const observer = new ResizeObserver(read)
    observer.observe(element)
    read()
    return () => observer.disconnect()
  }, [id, resize])
  useLayoutEffect(() => {
    const list = bar.current!
    const current = list.querySelector<HTMLElement>('.canvas-tab.selected')
    if (!current || dragging) return
    const reveal = () => {
      if (current.offsetLeft < list.scrollLeft) list.scrollLeft = current.offsetLeft
      else if (current.offsetLeft + current.offsetWidth > list.scrollLeft + list.clientWidth)
        list.scrollLeft = current.offsetLeft + current.offsetWidth - list.clientWidth
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    observer.observe(current)
    reveal()
    // Chrome can finish a native edge scroll just after dragend.
    const frame = requestAnimationFrame(reveal)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [id, editing, group.children.length, group.active, dragging])
  const hover = (e: DragEvent<HTMLElement>, over: string, side: TabPlacement, box?: Bounds) => {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (drag.over !== over || drag.side !== side || !!drag.box !== !!box)
      setDrag({ id: drag.id, over, side, box })
  }
  // Dragging the selected tab above its own page targets the rest of
  // the group. The center and an only tab have no local drop action.
  const destination =
    drag?.id !== drag?.over
      ? drag?.over
      : drag?.box && drag.side !== 'after' && drag.id === id
        ? neighbor?.id
        : undefined
  const drop = (e: DragEvent) => {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    if (drag.side && destination) act({ kind: 'move', id: drag.id, to: destination, side: drag.side })
    setDrag(undefined)
  }
  const move = (index: number) => {
    const target = group.children[index].id
    choose(target)
    bar
      .current!.querySelector<HTMLButtonElement>('[data-sheet="' + target + '"]')
      ?.focus({ preventScroll: true })
  }
  return (
    <section
      className={'canvas-group' + (active ? ' current' : '')}
      role="group"
      aria-label={title + ' 그룹'}
      data-group={id}
    >
      <div className="canvas-strip">
        <div
          className="canvas-list"
          data-dragging={dragging || undefined}
          ref={bar}
          role="tablist"
          aria-label="캔버스 탭"
          onWheel={(e) => {
            const el = e.currentTarget
            if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth)
              el.scrollLeft += e.deltaY
          }}
          {...scroll}
          onDrop={(e) => {
            if (!drag) return
            e.preventDefault()
            const slot = insertionAt(e.currentTarget, e.clientX, e.clientY)
            if (slot && slot.over !== drag.id)
              act({ kind: 'move', id: drag.id, to: slot.over, side: slot.side })
            setDrag(undefined)
          }}
        >
          {group.children.map((tab, i) => {
            const selected = i === group.active
            const pending = refs(tab.layout).some((tool) => editor.hasPending(tool))
            const Icon =
              'ref' in tab.layout
                ? PanelTop
                : tab.layout.kind === 'canvas'
                  ? Grid2x2
                  : tab.layout.kind === 'tabs'
                    ? PanelsTopLeft
                    : Columns2
            const side = drag?.over === tab.id && !drag.box ? drag.side : ''
            return (
              <div
                key={tab.id}
                data-page-id={tab.id}
                className={
                  'canvas-tab' + (selected ? ' selected' : '') + (side ? ' insert-' + side : '')
                }
              >
                {editing === tab.id ? (
                  <input
                    className="rename-tab"
                    aria-label="캔버스 이름"
                    autoFocus
                    maxLength={64}
                    defaultValue={tab.title}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => finish(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        finish(e.currentTarget.value)
                        focusSheet(id)
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        edit(undefined)
                        focusSheet(id)
                      }
                    }}
                  />
                ) : (
                  <button
                    role="tab"
                    id={'sheet-tab-' + tab.id}
                    data-sheet={tab.id}
                    aria-label={tab.title}
                    title={tab.title}
                    aria-selected={selected}
                    aria-description={pending ? '미확정 변경 있음' : undefined}
                    tabIndex={selected ? 0 : -1}
                    aria-controls={selected ? 'sheet-panel-' + tab.id : undefined}
                    draggable={!condensed}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('application/x-everlight-tab', tab.id)
                      setDrag({ id: tab.id })
                    }}
                    onDragEnd={() => setDrag(undefined)}
                    onFocus={(e) => {
                      ctx.tabFocus.current = e.currentTarget
                    }}
                    onBlur={(e) => {
                      const element = e.currentTarget
                      queueMicrotask(() => {
                        if (
                          element.isConnected &&
                          ctx.tabFocus.current === element &&
                          document.activeElement !== element
                        )
                          ctx.tabFocus.current = null
                      })
                    }}
                    onClick={() => choose(tab.id)}
                    onDoubleClick={() => rename(tab.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      choose(tab.id)
                      setMenu(true)
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && multi) act({ kind: 'close', id: tab.id })
                    }}
                    onKeyDown={(e) => {
                      const n = group.children.length
                      if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                        const left = e.key === 'ArrowLeft'
                        const target = group.children[i + (left ? -1 : 1)]
                        if (target)
                          act({
                            kind: 'move',
                            id: tab.id,
                            to: target.id,
                            side: left ? 'before' : 'after',
                          })
                      } else if (e.key === 'F2') rename(tab.id)
                      else if (e.key === 'ArrowRight') move((i + 1) % n)
                      else if (e.key === 'ArrowLeft') move((i + n - 1) % n)
                      else if (e.key === 'Home') move(0)
                      else if (e.key === 'End') move(n - 1)
                      else if (e.key === 'Delete' && multi) act({ kind: 'close', id: tab.id })
                      else return
                      e.preventDefault()
                    }}
                  >
                    <Icon />
                    <span>{tab.title}</span>
                    {pending && <i className="pending-dot" aria-hidden />}
                  </button>
                )}
                {multi && editing !== tab.id && (
                  <Button
                    label={tab.title + ' 닫기'}
                    className="close-tab"
                    tabIndex={selected ? 0 : -1}
                    icon={X}
                    onClick={() => act({ kind: 'close', id: tab.id })}
                  />
                )}
              </div>
            )
          })}
        </div>
        <Button
          label="새 캔버스"
          icon={Plus}
          className="new-tab"
          onClick={() => act({ kind: 'new', at: id })}
        />
        <div className="group-actions">
          {condensed && (
            <Button label="탭과 명령 찾기" icon={Search} className="quick-narrow" onClick={ctx.search} />
          )}
          {!condensed && (
            <>
              {grouped && (
                <Button
                  label="그룹에 맞추기"
                  icon={Maximize2}
                  onClick={() => {
                    editor.focusTab(id)
                    ctx.fit(id)
                  }}
                />
              )}
              {grouped && (
                <Button
                  label={toggleLabel}
                  text={indicator}
                  title={toggleLabel + ' · Alt + Enter'}
                  icon={maximized ? Minimize : Maximize}
                  className={maximized ? 'restore-group' : ''}
                  onClick={toggle}
                />
              )}
              <Button
                label="오른쪽으로 분할"
                icon={Columns2}
                title={group.children.length > 1 ? '현재 탭을 오른쪽으로 분할' : '오른쪽에 새 캔버스'}
                onClick={() => split('right')}
              />
              <Button
                label="아래로 분할"
                icon={Rows2}
                title={group.children.length > 1 ? '현재 탭을 아래로 분할' : '아래에 새 캔버스'}
                onClick={() => split('bottom')}
              />
            </>
          )}
          <Button
            label="캔버스 메뉴"
            icon={Ellipsis}
            onClick={() => {
              editor.focusTab(id)
              setMenu(true)
            }}
          />
        </div>
      </div>
      <div
        ref={surface}
        className="canvas-page"
        data-page={id}
        id={'sheet-panel-' + id}
        role="tabpanel"
        aria-label={title}
      >
        {ctx.children(sheet)}
        {drag && (
          <div
            className="tab-target"
            onDrop={drop}
            onDragOver={(e) => {
              const b = e.currentTarget.getBoundingClientRect()
              const { side, rect } = dockZone(
                { left: 0, top: 0, width: b.width, height: b.height },
                e.clientX - b.x,
                e.clientY - b.y,
              )
              hover(e, id, side === 'tab' ? 'after' : side, rect)
            }}
          >
            {drag.over === id && destination && drag.box && (
              <div className="dock-hint" role="status" style={drag.box}>
                <span>
                  {drag.side === 'after'
                    ? '그룹에 합치기'
                    : dockNames[drag.side as keyof typeof dockNames] + '로 분할'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
      {menu && (
        <Modal title={title} close={() => setMenu(false)}>
          <div className="modal-content">
            <Button
              label="캔버스 이름 바꾸기"
              text="이름 바꾸기"
              icon={Pencil}
              onClick={() => rename(id)}
            />
            <Button
              label="캔버스 복제"
              text="이 캔버스 복제"
              icon={Copy}
              onClick={() => {
                setMenu(false)
                act({ kind: 'new', at: id, copy: true })
              }}
            />
            {group.active > 0 && (
              <Button
                label="탭 왼쪽으로"
                text="탭 왼쪽으로"
                icon={ArrowLeftToLine}
                onClick={() => {
                  setMenu(false)
                  act({ kind: 'move', id, to: group.children[group.active - 1].id, side: 'before' })
                }}
              />
            )}
            {group.active < group.children.length - 1 && (
              <Button
                label="탭 오른쪽으로"
                text="탭 오른쪽으로"
                icon={ArrowRightToLine}
                onClick={() => {
                  setMenu(false)
                  act({ kind: 'move', id, to: group.children[group.active + 1].id, side: 'after' })
                }}
              />
            )}
            {grouped && (
              <>
                {!condensed && (
                  <Button
                    label={toggleLabel + ' 전환'}
                    text={toggleLabel}
                    icon={maximized ? Minimize : Maximize}
                    onClick={toggle}
                  />
                )}
                {allGroups(tree)
                  .map((g) => g.children[g.active])
                  .filter((t) => t.id !== id)
                  .map((other) => (
                    <Button
                      key={other.id}
                      icon={PanelsTopLeft}
                      label={other.title + ' 그룹으로 이동'}
                      text={other.title + ' 그룹으로 이동'}
                      onClick={() => {
                        setMenu(false)
                        act({ kind: 'move', id, to: other.id, side: 'after' })
                      }}
                    />
                  ))}
                <Button
                  label="모든 그룹 합치기"
                  text="모든 그룹 합치기"
                  icon={PanelsTopLeft}
                  onClick={() => {
                    setMenu(false)
                    act({ kind: 'join', id })
                  }}
                />
              </>
            )}
            <Button
              label="현재 캔버스 닫기"
              text="현재 캔버스 닫기"
              icon={X}
              disabled={!multi}
              onClick={() => {
                setMenu(false)
                act({ kind: 'close', id })
              }}
            />
          </div>
        </Modal>
      )}
    </section>
  )
}
