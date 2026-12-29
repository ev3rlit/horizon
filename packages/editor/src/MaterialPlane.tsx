import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as Point,
} from 'react'
import { graphValue } from '@everlight/rendering/material'
import type { Editor } from './model/editor'
import type { Canvas, Pair } from './model/workspace'
import { refs } from './model/workspace'
import { screenToWorld, centerOn, fit, type PlaneItem } from './model/spatial'
import { takeMaterialFocus } from './model/material-plane'
import type { PlaneProps } from './ui/Layout'
import { deskFor, describe, ref, type Ref } from './material-desk'
import {
  materialGeometry,
  materialVisible,
  headHeight,
  rowHeight,
  type MaterialNode,
} from './material-spatial'
import { portColor, Thumb } from './MaterialGraph'
import MaterialPicker from './MaterialPicker'
import './material-plane.css'

type Props = PlaneProps & {
  editor: Editor
  sheet: string
  report: (sheet: string, items?: PlaneItem[]) => void
  tiles: Canvas['children']
}
type Picker = { at: Pair; point: Pair; find: boolean; from?: Ref; drop?: { use: string; as: string } }
type Drag = {
  id: number
  start: Pair
  origin: Pair
  source?: Ref
  nodes: Map<string, Pair>
  moved?: boolean
  delta?: Pair
}
function line(ax: number, ay: number, bx: number, by: number) {
  const bend = Math.max(18, Math.min(160, Math.abs(bx - ax) * 0.5))
  return `M${ax} ${ay} C${ax + bend} ${ay} ${bx - bend} ${by} ${bx} ${by}`
}
function label(p: Ref) {
  return p.ref + (p.port ? '.' + p.port : '')
}
const marker = (n: MaterialNode): PlaneItem => ({
  id: n.id,
  label: n.id + ' · ' + (n.entry?.label ?? n.call.use),
  position: [n.x, n.y],
  size: [n.w, n.h],
})

/** Function calls are direct siblings of the editor tiles. No inner viewport,
 * scroll offsets or local zoom. Only the board maps screen points to world units. */
export default function MaterialPlane({
  editor,
  sheet,
  host,
  nav,
  size,
  snap,
  navigate,
  marquee,
  report,
  tiles,
}: Props) {
  const desk = deskFor(editor)
  useSyncExternalStore(desk.subscribe, desk.snapshot)
  const { calls, out } = desk.state
  const [initialTiles] = useState(tiles)
  const geometry = useMemo(
    () => materialGeometry(desk, initialTiles),
    [desk, calls, desk.catalog, desk.layout.xy, initialTiles],
  )
  const { nodes, edges } = geometry
  const index = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const [menu, setMenu] = useState<Picker>()
  const [ghost, wire] = useState<string>()
  const [shift, offset] = useState<{ ids: Set<string>; delta: Pair }>()
  const gesture = useRef<Drag | null>(null)
  const selected = new Set(desk.selected)
  const rect = {
    x: -nav.x / nav.scale - 48,
    y: -nav.y / nav.scale - 48,
    w: size[0] / nav.scale + 96,
    h: size[1] / nav.scale + 96,
  }
  const dx = (id: string) => (shift?.ids.has(id) ? shift.delta[0] : 0)
  const dy = (id: string) => (shift?.ids.has(id) ? shift.delta[1] : 0)
  function go(id: string) {
    const n = index.get(id)
    if (n) {
      desk.select(id)
      navigate(centerOn(marker(n), size))
    }
  }
  // Expanding a large recipe must not auto-fit the camera below the panel detail level.
  // The normal fit and minimap commands still see every newly exposed node.
  const priorCalls = useRef(calls)
  useLayoutEffect(() => {
    if (priorCalls.current !== calls && calls.length > priorCalls.current.length && desk.state.catalog)
      navigate(nav)
    priorCalls.current = calls
  }, [calls, desk, navigate, nav])
  useLayoutEffect(() => {
    report(sheet, nodes.map(marker))
    return () => report(sheet)
  }, [nodes, report, sheet])
  useLayoutEffect(() => {
    if (!takeMaterialFocus(editor, sheet) || !desk.call) return
    const node = index.get(desk.call.options.as)
    if (!node) return
    const inspector = tiles.find((tile) =>
      refs(tile.content).some((id) => editor.kind(id) === 'material-inspector'),
    )
    const frame = inspector && fit({ kind: 'canvas', children: [marker(node), inspector] }, size)
    navigate(frame && frame.scale >= 0.65 ? frame : centerOn(marker(node), size))
  })
  useLayoutEffect(() => {
    if (!marquee) return
    const a = screenToWorld(nav, ...marquee.a),
      b = screenToWorld(nav, ...marquee.b)
    const box = {
      x: Math.min(a[0], b[0]),
      y: Math.min(a[1], b[1]),
      w: Math.abs(a[0] - b[0]),
      h: Math.abs(a[1] - b[1]),
    }
    desk.selected = nodes.filter((n) => materialVisible(n, box)).map((n) => n.id)
    desk.output = undefined
    desk.refresh()
  }, [marquee, desk])
  function point(e: { clientX: number; clientY: number }): Pair {
    const r = host.current!.getBoundingClientRect()
    return screenToWorld(
      nav,
      ((e.clientX - r.left) * size[0]) / r.width,
      ((e.clientY - r.top) * size[1]) / r.height,
    )
  }
  function blank(el: EventTarget | null) {
    return el === host.current || el === host.current?.querySelector(':scope > .plane')
  }
  function pick(e: { clientX: number; clientY: number }, find = false, from?: Ref) {
    setMenu({ at: [e.clientX, e.clientY], point: point(e), find, from })
  }
  const addAt = useEffectEvent((e: MouseEvent) => {
    if (!blank(e.target)) return
    e.preventDefault()
    pick(e)
  })
  const drop = useEffectEvent((e: DragEvent) => {
    if (!e.dataTransfer || (!blank(e.target) && !(e.target as Element).closest('[data-node],.mt-lines')))
      return
    const d = e.dataTransfer
    if (
      !d.types.some(
        (t) =>
          t === 'application/everlight-function' ||
          t === 'application/everlight-material' ||
          t === 'application/everlight-catalog',
      )
    )
      return
    e.preventDefault()
    if (e.type !== 'drop') return
    const use = d.getData('application/everlight-function'),
      asset = d.getData('application/everlight-material')
    const material = d.getData('application/everlight-catalog')
    if (material && desk.library.get(material)) {
      const as = (e.target as Element).closest<HTMLElement>('[data-node]')?.dataset.node
      if (as)
        setMenu({
          at: [e.clientX, e.clientY],
          point: point(e),
          find: false,
          drop: { use: material, as },
        })
      else {
        navigate(nav)
        desk.addCatalog(material, point(e))
      }
    } else if (use && desk.entry(use)) {
      navigate(nav)
      desk.add(use, {}, point(e))
    } else if (asset) desk.loadAsset(asset)
  })
  function chooseOutput(source: Ref) {
    const off = desk.output?.ref === source.ref && desk.output.port === source.port
    desk.select(source.ref)
    desk.output = off ? undefined : source
    desk.refresh()
  }
  function begin(e: Point<HTMLButtonElement>, n: MaterialNode, port?: string) {
    if (e.button !== 0) return
    e.preventDefault()
    const multi = e.metaKey || e.shiftKey || e.ctrlKey
    if (!port && (multi || !selected.has(n.id))) desk.select(n.id, multi)
    if (!port && !desk.selected.includes(n.id)) return
    const positions = new Map<string, Pair>()
    if (!port)
      for (const id of desk.selected) {
        const p = index.get(id)
        if (p) positions.set(id, [p.x, p.y])
      }
    const board = host.current!
    board.focus({ preventScroll: true })
    board.setPointerCapture(e.pointerId)
    gesture.current = {
      id: e.pointerId,
      start: point(e),
      nodes: positions,
      origin: port
        ? [n.x + n.w, n.y + headHeight + (n.outputs.indexOf(port) + 0.5) * rowHeight]
        : [n.x, n.y],
      source: port ? { ref: n.id, port } : undefined,
    }
  }
  const move = useEffectEvent((e: PointerEvent) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    const p = point(e),
      x = p[0] - g.start[0],
      y = p[1] - g.start[1]
    if (!g.moved && Math.hypot(x, y) * nav.scale < 3) return
    g.moved = true
    if (g.source) {
      wire(line(...g.origin, ...p))
      return
    }
    const unit = snap && !e.altKey ? 8 : 1
    const delta = (value: number, change: number) => Math.round((value + change) / unit) * unit - value
    g.delta = [delta(g.origin[0], x), delta(g.origin[1], y)]
    offset({ ids: new Set(g.nodes.keys()), delta: g.delta })
  })
  function end() {
    gesture.current = null
    offset(undefined)
    wire(undefined)
  }
  const finish = useEffectEvent((e: PointerEvent) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    end()
    if (e.type !== 'pointerup') return
    if (g.source) {
      if (!g.moved) {
        chooseOutput(g.source)
        return
      }
      const target = document.elementFromPoint(e.clientX, e.clientY)
      const socket = target?.closest<HTMLElement>('[data-inlet]')
      const id = socket?.closest<HTMLElement>('[data-node]')?.dataset.node
      if (id && socket?.dataset.inlet && socket.closest('.board') === host.current)
        desk.connect(id, socket.dataset.inlet, g.source)
      else if (blank(target)) pick(e, false, g.source)
    } else if (g.delta) {
      const [x, y] = g.delta
      navigate(nav)
      const updates = new Map<string, Pair>()
      for (const [id, p] of g.nodes) updates.set(id, [p[0] + x, p[1] + y])
      desk.place(updates)
    }
  })
  const key = useEffectEvent((e: KeyboardEvent) => {
    const el = e.target as Element
    if (
      el.closest('.board') !== host.current ||
      el.closest('.tile, input, textarea, select, [contenteditable]')
    )
      return
    const cmd = e.metaKey || e.ctrlKey
    if (e.altKey || e.isComposing) return
    const r = host.current!.getBoundingClientRect()
    const center = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
    if (e.key === 'Escape') {
      end()
      desk.output = undefined
      desk.refresh()
    } else if (cmd && e.code === 'KeyF') pick(center, true)
    else if (cmd && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      if (e.shiftKey || e.code === 'KeyY') desk.redo()
      else desk.undo()
    } else if (!cmd && e.key === ' ' && el === host.current) pick(center)
    else if (!cmd && (e.key === 'Backspace' || e.key === 'Delete') && desk.selected.length)
      desk.apply(desk.selected.map((as) => ({ op: 'remove', as })))
    else return
    e.preventDefault()
    e.stopPropagation()
  })
  const clear = useEffectEvent((e: PointerEvent) => {
    if (blank(e.target) && desk.output) {
      desk.output = undefined
      desk.refresh()
    }
  })
  useEffect(() => {
    const el = host.current!
    const events = new AbortController(),
      opts = { signal: events.signal }
    el.addEventListener('dblclick', addAt, opts)
    el.addEventListener('contextmenu', addAt, opts)
    el.addEventListener('pointerdown', clear, opts)
    el.addEventListener('pointermove', move, opts)
    el.addEventListener('pointerup', finish, opts)
    el.addEventListener('pointercancel', finish, opts)
    el.addEventListener('lostpointercapture', finish, opts)
    el.addEventListener('dragover', drop, opts)
    el.addEventListener('drop', drop, opts)
    el.addEventListener('keydown', key, opts)
    return () => events.abort()
  }, [host])
  const a = menu?.from && index.get(menu.from.ref)
  const pending =
    a && menu
      ? line(
          a.x + a.w,
          a.y + headHeight + (Math.max(0, a.outputs.indexOf(menu.from?.port ?? '')) + 0.5) * rowHeight,
          ...menu.point,
        )
      : ghost
  const overview = nav.scale < 0.45
  return (
    <>
      <svg className="mt-lines" aria-label="함수 연결선" width="1" height="1">
        {edges.map((e) => {
          const ax = e.ax + dx(e.from),
            ay = e.ay + dy(e.from),
            bx = e.bx + dx(e.to),
            by = e.by + dy(e.to)
          if (
            !materialVisible(
              {
                x: Math.min(ax, bx) - 160,
                y: Math.min(ay, by),
                w: Math.abs(ax - bx) + 320,
                h: Math.abs(ay - by),
              },
              rect,
            )
          )
            return null
          const color = portColor(
            index.get(e.from)?.entry?.outputs.find((o) => o.id === e.port)?.kind ?? '',
          )
          const d = line(ax, ay, bx, by)
          return (
            <g
              key={e.to + '/' + e.input}
              className={selected.has(e.from) || selected.has(e.to) ? 'hot' : ''}
              onDoubleClick={(event) => {
                event.stopPropagation()
                desk.apply({ op: 'disconnect', as: e.to, input: e.input })
              }}
            >
              <title>
                {e.from}.{e.port} → {e.to}.{e.input} · 두 번 눌러 해제
              </title>
              <path d={d} className="mt-hit" />
              <path d={d} stroke={color} />
            </g>
          )
        })}
        {pending && <path stroke="#9bf2d2" strokeDasharray="6 4" d={pending} />}
      </svg>
      {!nodes.length && (
        <div className="mt-first">
          <b>첫 함수를 추가하세요</b>
          <span>빈 곳을 두 번 누르거나 라이브러리에서 함수를 끌어 놓으세요.</span>
        </div>
      )}
      {nodes.map((n) => {
        const x = n.x + dx(n.id),
          y = n.y + dy(n.id)
        if (!materialVisible({ x, y, w: n.w, h: n.h }, rect)) return null
        const { entry, id, call } = n
        const last = out?.ref === id
        return (
          <article
            key={id}
            data-node={id}
            className={'mt-call' + (selected.has(id) ? ' active' : '') + (overview ? ' distant' : '')}
            style={{ left: x, top: y, width: n.w, height: n.h }}
          >
            <button
              type="button"
              className="mt-handle"
              aria-label={id + ' ' + call.use}
              aria-pressed={selected.has(id)}
              onPointerDown={(e) => begin(e, n)}
              onClick={(e) => {
                if (e.detail === 0) desk.select(id, e.shiftKey || e.metaKey)
              }}
              onDoubleClick={() => go(id)}
            >
              {nav.scale >= 0.6 && <Thumb desk={desk} as={id} port={n.outputs[0]} />}
              <span>
                <b>{id}</b>
                <small>{entry?.label ?? call.use}</small>
              </span>
            </button>
            {!overview && (
              <>
                <div className="mt-sockets">
                  <div>
                    {entry?.inputs
                      .filter((i) => i.connectable)
                      .map((i) => {
                        const from = ref(graphValue(call.options, i.id))
                        return (
                          <button
                            key={i.id}
                            title={(from ? label(from) + ' → ' : '') + i.id + ' · ' + describe(i)}
                            aria-label={id + ' 입력 ' + i.id}
                            data-inlet={i.id}
                            style={{ color: portColor(i.kind) }}
                            onClick={() => {
                              if (desk.output) desk.connect(id, i.id, desk.output)
                              else desk.select(id)
                            }}
                          >
                            <i className={from ? 'wired' : ''} />
                            <span>{i.id}</span>
                          </button>
                        )
                      })}
                  </div>
                  <div>
                    {entry?.outputs.map((p) => (
                      <button
                        key={p.id}
                        title={describe(p) + ' · 입력 또는 빈 곳으로 끌기'}
                        aria-label={id + ' 출력 ' + p.id}
                        aria-pressed={desk.output?.ref === id && desk.output.port === p.id}
                        style={{ color: portColor(p.kind) }}
                        onPointerDown={(e) => begin(e, n, p.id)}
                        onClick={(e) => {
                          if (e.detail === 0) chooseOutput({ ref: id, port: p.id })
                        }}
                      >
                        <span>{p.id}</span>
                        <i className="wired" />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-footer">
                  <span title={desk.layout.notes[id]}>
                    {[desk.layout.groups[id], desk.layout.notes[id]].filter(Boolean).join(' · ') ||
                      call.use}
                  </span>
                  {entry?.outputs
                    .filter((p) => p.kind === 'surface')
                    .map((p) => (
                      <button
                        key={p.id}
                        aria-pressed={last}
                        onClick={() => desk.apply({ op: 'output', as: id, port: p.id })}
                      >
                        최종
                      </button>
                    ))}
                </div>
              </>
            )}
          </article>
        )
      })}
      {menu && (
        <MaterialPicker
          desk={desk}
          {...menu}
          close={() => {
            setMenu(undefined)
            host.current?.focus({ preventScroll: true })
          }}
          go={go}
          reset={() => navigate(undefined)}
        />
      )}
    </>
  )
}
