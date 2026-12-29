import {
  useId,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type PointerEvent as Point,
} from 'react'
import type { Sheet } from '../model/canvases'
import type { Slots } from './slots'
import {
  mapAt,
  refs,
  type Canvas,
  type Layout,
  type Pair,
  type WorkspaceChange,
} from '../model/workspace'
import { Button, Divider } from './controls'
import {
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  Group,
  GripHorizontal,
  Ungroup,
  X,
} from 'lucide-react'

import {
  alignTiles,
  centerOn,
  detail,
  fit,
  groupTiles,
  inRect,
  screenToWorld,
  spread,
  ungroupTile,
  verticalScale,
  zoom,
  type Navigation,
} from '../model/spatial'
export type Navigate = (state: Navigation | undefined) => void
/** Content projected into the existing world plane. The board owns its only camera. */
export type PlaneProps = {
  host: RefObject<HTMLDivElement | null>
  nav: Navigation
  navigate: Navigate
  size: Pair
  snap: boolean
  marquee?: { a: Pair; b: Pair }
}
export type LayoutProps = {
  plane?: (props: PlaneProps) => ReactNode
  editor: {
    notes: { links: { from: string; to: string; label: string }[] }
    layout(changes: readonly WorkspaceChange[], page: string): void
    report(error: unknown): void
  }
  insert?: (path: number[], position: Pair, pointer: Pair, nav: Navigation) => void
  keepMounted?: boolean
  sheet: Sheet
  grouped: boolean
  slots: Slots
  focus?: { id: string }
  title: (id: string) => string
  nav?: Navigation
  navigate: Navigate
  snap: boolean
}
function Slot({ id, slots }: { id: string; slots: Slots }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => slots.mount(id, ref.current!), [id, slots])
  return <div className="slot" ref={ref} />
}
function front(node: Layout): string {
  if ('ref' in node) return node.ref
  if (node.kind === 'canvas') return front(node.children[0].content)
  return front(node.children[node.kind === 'tabs' ? node.active : 0])
}
function groupTitle(node: Layout, title: LayoutProps['title']) {
  const ids = refs(node)
  if ('kind' in node && ids.length > 2)
    return { canvas: '캔버스', tabs: '탭', split: '분할' }[node.kind] + ' · ' + ids.length + '개'
  return ids.map(title).join(' + ')
}
type NodeProps = LayoutProps & { node: Layout; path: number[] }
export function LayoutNode(props: NodeProps) {
  const { node, path, slots, editor, title } = props
  const prefix = useId()
  const tabs = useRef<HTMLDivElement>(null)
  const active = 'kind' in node && node.kind === 'tabs' ? node.active : -1
  useLayoutEffect(() => {
    const strip = tabs.current
    const tab = strip?.children[active] as HTMLElement | undefined
    if (!strip || !tab) return
    const left = tab.offsetLeft,
      end = left + tab.offsetWidth - strip.clientWidth
    strip.scrollLeft = Math.max(end, Math.min(left, strip.scrollLeft))
  }, [active])
  if ('ref' in node) return <Slot slots={slots} id={node.ref} />
  if (node.kind === 'canvas') return <Board {...props} node={node} />
  const change = (next: Layout) =>
    editor.layout(
      [{ kind: 'layout', layout: mapAt(props.sheet.layout, path, () => next) }],
      props.sheet.id,
    )
  const child = (n: Layout, i: number) => <LayoutNode key={i} {...props} node={n} path={[...path, i]} />
  if (node.kind === 'split')
    return (
      <div
        className={'split ' + node.axis}
        style={{ '--ratio': node.ratio * 100 + '%' } as CSSProperties}
      >
        {child(node.children[0], 0)}
        <Divider axis={node.axis} ratio={node.ratio} set={(ratio) => change({ ...node, ratio })} />
        {child(node.children[1], 1)}
      </div>
    )
  const activate = (i: number) =>
    editor.layout([{ kind: 'activate', id: front(node.children[i]) }], props.sheet.id)
  return (
    <div className="tabbed">
      <div className="tabs" ref={tabs} role="tablist" aria-label="도구 탭">
        {node.children.map((n, i) => (
          <button
            key={i}
            role="tab"
            id={prefix + i}
            aria-controls={prefix + 'panel'}
            aria-selected={node.active === i}
            tabIndex={node.active === i ? 0 : -1}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
              e.preventDefault()
              const count = node.children.length
              const active =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? count - 1
                    : (i + (e.key === 'ArrowLeft' ? -1 : 1) + count) % count
              activate(active)
              const tab = e.currentTarget.parentElement!.children[active] as HTMLElement
              tab.focus()
            }}
            onClick={() => activate(i)}
          >
            {groupTitle(n, title)}
          </button>
        ))}
      </div>
      <div className="pane" role="tabpanel" id={prefix + 'panel'} aria-labelledby={prefix + node.active}>
        {child(node.children[node.active], node.active)}
      </div>
    </div>
  )
}

type Gesture = {
  pointer: number
  start: Pair
  mode: 'pan' | 'move' | 'size' | 'marquee'
  nav: Navigation
  index: number
  original: Canvas
  latest?: Canvas
}
function Board(props: NodeProps & { node: Canvas }) {
  const { node, path, editor, snap } = props
  const element = useRef<HTMLDivElement>(null)
  const drag = useRef<Gesture>(undefined)
  const [size, setSize] = useState<Pair>([1344, 720])
  const [local, setLocal] = useState<Navigation>()
  const [selected, select] = useState<number[]>([])
  const [marquee, setBox] = useState<{ a: Pair; b: Pair }>()
  const [preview, setPreview] = useState<Canvas>()
  const nav = (path.length ? local : props.nav) ?? fit(node, size)
  const navigate = path.length ? setLocal : props.navigate
  useLayoutEffect(() => {
    const board = element.current!
    const observer = new ResizeObserver(() => setSize([board.clientWidth, board.clientHeight]))
    observer.observe(board)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!path.length || !props.focus) return
    const tile = node.children.find((t) => refs(t.content).includes(props.focus!.id))
    if (tile) setLocal(centerOn(tile, size))
  }, [props.focus, size])
  const commit = (next: Canvas) =>
    editor.layout(
      [{ kind: 'layout', layout: mapAt(props.sheet.layout, path, () => next) }],
      props.sheet.id,
    )
  // A portalled title belongs to the tool's React tree. Start gestures at
  // its physical canvas, then route the captured pointer to that board.
  const begin = useEffectEvent((e: PointerEvent) => {
    const board = element.current!
    if (e.button !== 0 && e.button !== 1) return
    const target = e.target as HTMLElement
    if (target.closest('.board') !== board) return
    const handle = target.closest<HTMLElement>('[data-move],[data-size]')
    const tile = handle?.closest<HTMLElement>('[data-index]')
    if (!tile && target !== board && !target.classList.contains('plane') && e.button !== 1) return
    e.stopPropagation()
    e.preventDefault()
    const mode =
      !tile || e.button === 1
        ? e.shiftKey
          ? 'marquee'
          : 'pan'
        : handle!.hasAttribute('data-size')
          ? 'size'
          : 'move'
    if (mode === 'marquee' || mode === 'pan') select([])
    drag.current = {
      pointer: e.pointerId,
      start: [e.clientX, e.clientY],
      mode,
      nav,
      index: Number(tile?.dataset.index),
      original: node,
    }
    board.setPointerCapture(e.pointerId)
    board.focus({ preventScroll: true })
  })
  useLayoutEffect(() => {
    const board = element.current!
    board.addEventListener('pointerdown', begin)
    return () => board.removeEventListener('pointerdown', begin)
  }, [])
  const cancel = () => {
    if (!drag.current) return
    navigate(drag.current.nav)
    setBox(undefined)
    drag.current = undefined
    setPreview(undefined)
  }
  const move = (e: Point<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const bounds = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - d.start[0]) * size[0]) / bounds.width
    const y = ((e.clientY - d.start[1]) * size[1]) / bounds.height
    if (d.mode === 'marquee') {
      const a: Pair = [
        ((d.start[0] - bounds.x) * size[0]) / bounds.width,
        ((d.start[1] - bounds.y) * size[1]) / bounds.height,
      ]
      const b: Pair = [a[0] + x, a[1] + y]
      select(inRect(node, screenToWorld(nav, ...a), screenToWorld(nav, ...b)))
      setBox({ a, b })
      return
    }
    if (Math.hypot(x, y) < 3 && !d.latest && d.mode !== 'pan') return
    if (d.mode === 'pan') {
      navigate({ ...d.nav, x: d.nav.x + x, y: d.nav.y + y })
      return
    }
    const unit = snap && !e.altKey ? 8 : 1
    const change = (v: number, diff: number, scale = d.nav.scale) =>
      Math.round((v + diff / scale) / unit) * unit
    const layout = structuredClone(d.original)
    const t = layout.children[d.index]
    if (d.mode === 'move') {
      const indices = selected.includes(d.index) ? selected : [d.index]
      const dx = change(t.position[0], x) - t.position[0],
        dy = change(t.position[1], y, verticalScale(d.nav)) - t.position[1]
      for (const i of indices) {
        const item = layout.children[i]
        if (item) item.position = [item.position[0] + dx, item.position[1] + dy]
      }
    } else
      t.size = [
        Math.max(270, change(t.size[0], x)),
        Math.max(185, change(t.size[1], y, verticalScale(d.nav))),
      ]
    d.latest = layout
    navigate(d.nav)
    setPreview(layout)
  }
  const wheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const board = e.currentTarget
    if (
      (e.target as Element).closest('.board') !== board ||
      (e.target as Element).closest('.tool-host,.tabs,.divider')
    )
      return
    const b = board.getBoundingClientRect()
    e.stopPropagation()
    navigate(
      zoom(
        nav,
        Math.exp(-e.deltaY * 0.0016),
        ((e.clientX - b.x) * size[0]) / b.width,
        ((e.clientY - b.y) * size[1]) / b.height,
      ),
    )
  }
  const displayed = preview ?? node
  const tileOf = (id: string) => displayed.children.findIndex((t) => refs(t.content).includes(id))
  const combine = (fn: () => Canvas) => {
    try {
      commit(fn())
      select([])
      navigate(undefined)
    } catch (error) {
      editor.report(error)
    }
  }
  useLayoutEffect(() => {
    select([])
  }, [node])
  const stretch = verticalScale(nav) / nav.scale
  const density = props.grouped && !path.length ? Math.max(1, 0.94 / nav.scale) : 1
  const pitch = 22 * nav.scale * 2 ** Math.ceil(Math.log2(15 / (22 * nav.scale)))
  return (
    <div
      ref={element}
      className="board"
      tabIndex={0}
      aria-label={path.length ? '중첩 캔버스' : '공간 캔버스'}
      data-scale={nav.scale}
      style={{
        backgroundSize: pitch + 'px ' + pitch + 'px',
        backgroundPosition: nav.x + 'px ' + nav.y + 'px',
      }}
      onContextMenu={(e) => {
        if (!props.insert || e.defaultPrevented || drag.current) return
        const target = e.target as HTMLElement
        const board = e.currentTarget
        if (
          target.closest('.board') !== board ||
          (target !== board && !target.classList.contains('plane'))
        )
          return
        const b = board.getBoundingClientRect()
        if (!b.width || !b.height) return
        e.preventDefault()
        e.stopPropagation()
        const point = screenToWorld(
          nav,
          ((e.clientX - b.x) * board.clientWidth) / b.width,
          ((e.clientY - b.y) * board.clientHeight) / b.height,
        )
        board.focus({ preventScroll: true })
        props.insert(path, point, [e.clientX, e.clientY], nav)
      }}
      onWheel={wheel}
      onPointerMove={move}
      onPointerCancel={cancel}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d || d.pointer !== e.pointerId) return
        drag.current = undefined
        setBox(undefined)
        if (d.latest && d.original === node) commit(d.latest)
        setPreview(undefined)
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        const axis = (pos: string, neg: string) => Number(e.key === pos) - Number(e.key === neg)
        if (e.key === 'Escape') {
          cancel()
          select([])
          return
        }
        if (e.key === '0') navigate(undefined)
        if (['+', '=', '-'].includes(e.key))
          navigate(zoom(nav, e.key === '-' ? 0.85 : 1.18, size[0] / 2, size[1] / 2))
        if (e.key.startsWith('Arrow')) {
          e.preventDefault()
          navigate({
            ...nav,
            x: nav.x + axis('ArrowLeft', 'ArrowRight') * 48,
            y: nav.y + axis('ArrowUp', 'ArrowDown') * 48,
          })
        }
      }}
    >
      {!displayed.children.length && props.insert && (
        <div className="empty-board-hint">
          <span>빈 캔버스</span>
          <span>원하는 곳을 우클릭해 도구나 템플릿을 삽입하세요.</span>
        </div>
      )}
      <div
        className="plane"
        style={{ transform: 'translate(' + nav.x + 'px,' + nav.y + 'px) scale(' + nav.scale + ')' }}
      >
        {!path.length &&
          editor.notes.links.map(({ from, to, label }) => {
            const i = tileOf(from),
              j = tileOf(to)
            if (i === j || i < 0 || j < 0) return null
            const a = displayed.children[i],
              b = displayed.children[j]
            const ax = a.position[0] + a.size[0] / 2,
              ay = (a.position[1] + a.size[1] / 2) * stretch
            const bx = b.position[0] + b.size[0] / 2,
              by = (b.position[1] + b.size[1] / 2) * stretch
            return (
              <svg className="thread" key={from + '/' + to}>
                <title>{label}</title>
                <path
                  d={
                    'M' +
                    ax +
                    ' ' +
                    ay +
                    ' C' +
                    bx +
                    ' ' +
                    ay +
                    ' ' +
                    ax +
                    ' ' +
                    by +
                    ' ' +
                    bx +
                    ' ' +
                    by
                  }
                />
              </svg>
            )
          })}
        {!path.length && props.plane?.({ host: element, nav, navigate, size, snap, marquee })}
        {displayed.children.map((tile, i) => {
          const level = props.keepMounted ? 'active' : detail(tile, nav, size)
          if (level === 'hidden') return null
          const grouped = 'kind' in tile.content && tile.content.kind === 'canvas'
          const tiny =
            level === 'overview' &&
            (tile.size[0] * nav.scale < 87 || tile.size[1] * verticalScale(nav) < 32)
          const title = level === 'overview' ? groupTitle(tile.content, props.title) : ''
          return (
            <div
              key={'ref' in tile.content ? tile.content.ref : i}
              className={'tile' + (selected.includes(i) ? ' selected' : '')}
              data-index={i}
              style={{
                left: tile.position[0],
                top: tile.position[1] * stretch,
                width: tile.size[0],
                height: tile.size[1] * stretch,
              }}
            >
              {!('ref' in tile.content) && (
                <div data-move className="group-grip" title="묶음 이동">
                  <GripHorizontal />
                </div>
              )}
              {grouped && (
                <Button
                  label="묶음 풀기"
                  className="ungroup"
                  icon={Ungroup}
                  onClick={() => combine(() => ungroupTile(node, i))}
                />
              )}
              {level === 'overview' ? (
                <button
                  className={'overview' + (tiny ? ' marker' : '')}
                  aria-label={title}
                  title={title}
                  style={{ fontSize: Math.min(52, 16 / nav.scale) }}
                  onClick={() => navigate(centerOn(tile, size))}
                >
                  {!tiny && title}
                </button>
              ) : (
                <div
                  className="tile-content"
                  style={{
                    width: 100 / density + '%',
                    height: 100 / density + '%',
                    transform: 'scale(' + density + ')',
                  }}
                >
                  <LayoutNode {...props} node={tile.content} path={[...path, i]} />
                </div>
              )}
              <div className="size-grip" data-size title="크기 조절" />
            </div>
          )
        })}
      </div>
      {marquee && (
        <div
          className="marquee"
          style={{
            left: Math.min(marquee.a[0], marquee.b[0]),
            top: Math.min(marquee.a[1], marquee.b[1]),
            width: Math.abs(marquee.a[0] - marquee.b[0]),
            height: Math.abs(marquee.a[1] - marquee.b[1]),
          }}
        />
      )}
      {selected.length > 1 && !marquee && (
        <div className="selection-tools">
          <span>{selected.length}개</span>
          <Button
            label="선택 묶기"
            text="묶기"
            icon={Group}
            onClick={() => combine(() => groupTiles(node, selected))}
          />
          <Button
            label="왼쪽 정렬"
            icon={AlignStartVertical}
            onClick={() => combine(() => alignTiles(node, selected, 'left'))}
          />
          <Button
            label="위쪽 정렬"
            icon={AlignStartHorizontal}
            onClick={() => combine(() => alignTiles(node, selected, 'top'))}
          />
          <Button
            label="가로 간격 동일하게"
            icon={AlignHorizontalDistributeCenter}
            disabled={selected.length < 3}
            onClick={() => combine(() => spread(node, selected, 'x'))}
          />
          <Button label="선택 해제" icon={X} onClick={() => select([])} />
        </div>
      )}
    </div>
  )
}
