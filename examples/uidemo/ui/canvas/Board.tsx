import { useLayoutEffect, useState, useMemo, useRef, useEffect, type PointerEvent } from 'react'
import {
  ArrowLeft,
  Copy,
  GripVertical,
  Lock,
  LockOpen,
  Maximize,
  Minus,
  Plus,
  RotateCcw,
  X,
  PanelsTopLeft,
  Check,
  ChevronDown,
} from 'lucide-react'
import { resolveDesign, type Customization } from '../app/project'
import { catalog, samples, type SampleId } from './catalog'
import { defaultTiles, fit, insert, layout, zoom, type Camera, type Tile } from './layout'
import { Preview } from './Preview'

const key = 'everlight.uidemo.canvas.v1'
function restore() {
  try {
    return layout.parse(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return defaultTiles
  }
}
const choices = [
  ['outlined', '버튼', '기본', '윤곽선'],
  ['timetable', '출격', '승차권', '전광판'],
  ['strip', '능력치', '기록표', '분할형'],
] as const
const palette = ['#ffe337', '#72efc4', '#78c8ff', '#d8b1ff', '#ffa488']

export function Board({
  initial,
  apply,
  close,
}: {
  initial: Customization
  apply: (value: Customization) => boolean
  close: () => void
}) {
  const [options, set] = useState(initial)
  const [tiles, change] = useState<Tile[]>(restore)
  const [active, select] = useState<number>()
  const [error, warn] = useState('')
  const [adding, menu] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const [view, move] = useState<Camera>({ x: 0, y: 0, scale: 1 })
  const [dragging, drag] = useState(false)
  const gesture = useRef<{
    pointer: number
    startX: number
    startY: number
    tile?: Tile
    view: Camera
  } | null>(null)
  const design = useMemo(() => resolveDesign(options), [options])
  const original = useMemo(() => resolveDesign({}), [])
  const color = String(design.tokens['--signal'])
  const radius = parseInt(String(design.tokens['--corner']))
  const all = useRef(tiles)
  all.current = tiles
  function center(list = all.current) {
    const el = area.current!
    move(fit(list, el.clientWidth, el.clientHeight))
  }
  useLayoutEffect(() => {
    const el = area.current!
    const resize = new ResizeObserver(() => center())
    resize.observe(el)
    center()
    function wheel(event: WheelEvent) {
      event.preventDefault()
      const box = el.getBoundingClientRect()
      move((prev) =>
        zoom(prev, Math.exp(-event.deltaY * 0.0015), event.clientX - box.left, event.clientY - box.top),
      )
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      resize.disconnect()
      el.removeEventListener('wheel', wheel)
    }
  }, [])
  useEffect(() => {
    if (dragging) return
    try {
      localStorage.setItem(key, JSON.stringify(tiles))
    } catch {
      warn('배치를 저장할 수 없습니다.')
    }
  }, [tiles, dragging])
  function start(e: PointerEvent, tile?: Tile) {
    if (e.button !== 0 || gesture.current) return
    e.stopPropagation()
    menu(false)
    select(tile?.id)
    area.current!.setPointerCapture(e.pointerId)
    gesture.current = { pointer: e.pointerId, startX: e.clientX, startY: e.clientY, tile, view }
    drag(true)
  }
  function update(id: number, patch: Partial<Tile>) {
    change((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }
  function pan(e: PointerEvent) {
    const g = gesture.current
    if (!g || g.pointer !== e.pointerId) return
    const dx = e.clientX - g.startX,
      dy = e.clientY - g.startY
    if (g.tile) update(g.tile.id, { x: g.tile.x + dx / g.view.scale, y: g.tile.y + dy / g.view.scale })
    else move({ ...g.view, x: g.view.x + dx, y: g.view.y + dy })
  }
  function stop(e: PointerEvent) {
    if (gesture.current?.pointer === e.pointerId) {
      gesture.current = null
      drag(false)
    }
  }
  function magnify(factor: number) {
    const el = area.current!
    move(zoom(view, factor, el.clientWidth / 2, el.clientHeight / 2))
  }
  function add(kind: SampleId, copy?: Tile) {
    const el = area.current!
    const [w, h] = catalog[kind].size
    const next = insert(
      tiles,
      kind,
      copy ? copy.x + 36 : (el.clientWidth / 2 - view.x) / view.scale - w / 2,
      copy ? copy.y + 46 : (el.clientHeight / 2 - view.y) / view.scale - h / 2,
      copy?.fixed,
    )
    change(next)
    select(next.at(-1)!.id)
    menu(false)
  }
  return (
    <div className="workbench">
      <div className="board-bar">
        <button
          id="exitCanvas"
          title="변경을 적용하지 않고 타이틀로"
          aria-label="타이틀로"
          onClick={close}
        >
          <ArrowLeft />
        </button>
        <strong>
          <PanelsTopLeft />
          UI 캔버스
        </strong>
        <div className="relative">
          <button id="addSample" aria-expanded={adding} onClick={() => menu(!adding)}>
            <Plus />
            추가
            <ChevronDown />
          </button>
          {adding && (
            <div className="board-add">
              {samples.map((id) => (
                <button key={id} onClick={() => add(id)}>
                  {catalog[id].name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="board-zoom">
          <button aria-label="축소" onClick={() => magnify(1 / 1.2)}>
            <Minus />
          </button>
          <button className="zoom-label" title="100%" onClick={() => magnify(1 / view.scale)}>
            {Math.round(view.scale * 100)}%
          </button>
          <button aria-label="확대" onClick={() => magnify(1.2)}>
            <Plus />
          </button>
          <button aria-label="전체 보기" title="전체 보기" onClick={() => center()}>
            <Maximize />
          </button>
        </div>
        <button
          id="applyDesign"
          onClick={() => {
            if (!apply(options)) warn('저장 공간을 확인하세요.')
          }}
        >
          <Check />
          게임에 적용
        </button>
      </div>
      <div
        className="board-area"
        ref={area}
        onPointerDown={(e) => start(e)}
        onPointerMove={pan}
        onLostPointerCapture={stop}
        onPointerCancel={stop}
        onPointerUp={stop}
        style={{
          backgroundPosition: view.x + 'px ' + view.y + 'px',
          backgroundSize: Math.max(12, 24 * view.scale) + 'px ' + Math.max(12, 24 * view.scale) + 'px',
        }}
      >
        <div
          className="board-world"
          style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')' }}
        >
          {tiles.map((t) => {
            const sample = catalog[t.kind]
            return (
              <div
                className="board-tile"
                data-kind={t.kind}
                data-id={t.id}
                key={t.id}
                style={{ left: t.x, top: t.y, width: sample.size[0], zIndex: active === t.id ? 1 : 0 }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="tile-bar">
                  <button
                    className="tile-move"
                    title="드래그 또는 방향키로 이동"
                    onPointerDown={(e) => start(e, t)}
                    onKeyDown={(e) => {
                      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
                      e.preventDefault()
                      const step = e.shiftKey ? 32 : 8
                      update(t.id, {
                        x: t.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),
                        y: t.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0),
                      })
                    }}
                  >
                    <GripVertical />
                    {sample.name}
                    {t.fixed && <em>원본</em>}
                  </button>
                  <button
                    title="원본 디자인 고정"
                    aria-label="원본 디자인 고정"
                    aria-pressed={t.fixed}
                    onClick={() => update(t.id, { fixed: !t.fixed })}
                  >
                    {t.fixed ? <Lock /> : <LockOpen />}
                  </button>
                  <button title="복제" aria-label="복제" onClick={() => add(t.kind, t)}>
                    <Copy />
                  </button>
                  <button
                    title="제거"
                    aria-label="제거"
                    onClick={() => change(tiles.filter((x) => x !== t))}
                  >
                    <X />
                  </button>
                </div>
                <div className="tile-body" style={{ height: sample.size[1] }}>
                  <Preview sample={sample} design={t.fixed ? original : design} />
                </div>
              </div>
            )
          })}
        </div>
        {!tiles.length && <div className="empty-board">추가 버튼으로 화면과 컴포넌트를 배치하세요.</div>}
      </div>
      <div className="inspector">
        <div className="board-label">
          <span>디자인 토큰</span>
          <button aria-label="디자인 초기화" title="디자인 초기화" onClick={() => set({})}>
            <RotateCcw />
          </button>
        </div>
        <div className="board-field">
          강조색 <code>{color.toUpperCase()}</code>
        </div>
        <div className="palette">
          {palette.map((value) => (
            <button
              key={value}
              aria-label={value}
              aria-pressed={color === value}
              style={{ background: value }}
              onClick={() => set({ ...options, signal: value })}
            >
              {color === value && <Check />}
            </button>
          ))}
          <input
            type="color"
            aria-label="사용자 강조색"
            value={color}
            onChange={(e) => set({ ...options, signal: e.target.value })}
          />
        </div>
        <div className="board-field">
          모서리 <code>{radius} px</code>
        </div>
        <input
          type="range"
          min="0"
          max="22"
          aria-label="모서리"
          value={radius}
          onChange={(e) => set({ ...options, radius: +e.target.value })}
        />
        <div className="board-label">컴포넌트</div>
        {choices.map(([field, title, a, b]) => (
          <div key={field}>
            <div className="board-field">{title}</div>
            <div className="board-switch">
              {[a, b].map((name, i) => (
                <button
                  key={name}
                  aria-pressed={!!options[field] === !!i}
                  onClick={() => set({ ...options, [field]: !!i })}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        ))}
        <p>제목을 끌어 배치하세요. 자물쇠를 잠그면 원본 디자인을 유지합니다.</p>
        <button
          className="reset-layout"
          onClick={() => {
            change(defaultTiles)
            center(defaultTiles)
            select(undefined)
          }}
        >
          기본 배치 복원
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  )
}
