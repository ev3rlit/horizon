import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  CloudRain,
  Sun,
  Maximize,
  Minimize,
  Moon,
  RotateCcw,
  Layers,
  Footprints,
  X,
  Scan,
  Eye,
  ChevronDown,
  Blend,
} from 'lucide-react'
import {
  createYard,
  type Pixels,
  type Yard,
} from '../../../../examples/rendering/materials/courtyard/render'
import {
  walk,
  turn,
  approach,
  start,
  stops as titles,
  stopForKey,
  closeups,
  stopForLink,
} from '../../../../examples/rendering/materials/courtyard/level'
import { parts } from '../../../../examples/rendering/materials/courtyard/wear'
import type { Target, Application } from '../../../../examples/rendering/materials/courtyard/yard'
import type { LocalEdits } from '../../../../examples/rendering/materials/courtyard/coat-atlas'
import { finishOf } from '../../../../examples/rendering/materials/courtyard/finishes'
import { finishes, type FinishId } from '../../../../examples/rendering/materials/courtyard/surfaces'
import type { MaterialGraphFile } from '@everlight/rendering/material'
import { type MaterialDesk } from '../material-desk'
import { returnToMaterial } from '../model/material-plane'
import { CoatingControls } from './CoatingControls'
import { SurfaceAssignment } from './SurfaceAssignment'
import { replaySurfaces, type SurfaceAssignments } from './assignment'
import './walk.css'

const options = ['조명', '바탕색', '법선', '거칠기']
const initial = (area = stopForLink(new URLSearchParams(location.search).get('stop'))) => ({
  pose: start(area),
  rain: false,
  dark: false,
  wet: 0,
  night: 0,
  time: 0,
  channel: 0,
  showCoats: true,
  local: new Map() as LocalEdits,
  bases: new Map() as SurfaceAssignments,
  changes: 0,
  edits: {} as Partial<Record<FinishId, Pixels>>,
  files: {} as Partial<Record<FinishId, MaterialGraphFile>>,
  pending: undefined as undefined | { id: FinishId; original: string },
  area,
  immersive: true,
})
const visits = new WeakMap<MaterialDesk, ReturnType<typeof initial>>()
const pointing = { x: 0, y: 0 }
export default function Walk({ desk }: { desk: MaterialDesk }) {
  const [state] = useState(() => {
    if (!visits.has(desk)) visits.set(desk, initial())
    return visits.get(desk)!
  })
  const [immersive, expand] = useState(state.immersive)
  // Move a stable host so resizing the view preserves the GPU context and any bake in progress.
  const slot = useRef<HTMLDivElement>(null)
  const [host] = useState(() => document.createElement('div'))
  const baking = useRef<Worker | undefined>(undefined)
  useLayoutEffect(() => {
    host.style.display = 'contents'
    const parent = immersive ? document.body : slot.current!
    parent.appendChild(host)
    return () => host.remove()
  }, [host, immersive])
  const [status, setStatus] = useState('안뜰을 여는 중…'),
    [fault, error] = useState('')
  const [hidden, hide] = useState(false),
    [panel, menu] = useState(false)
  const [ready, mark] = useState(false),
    [picked, aim] = useState<Target>()
  const [pinned, pin] = useState<Target>()
  const target = picked && finishOf(parts[picked.part].base).source
  const subject = pinned ?? picked
  const [revision, paint] = useState(0)
  const [changed, edited] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null),
    engine = useRef<Yard | undefined>(undefined)
  const stick = useRef({ ...pointing }),
    keys = useRef(new Set<string>())
  const [restoring, resetting] = useState(false)
  const [refining, refine] = useState(false)
  function go(name: string) {
    state.pose = start(name)
    pin(undefined)
    state.area = name
    menu(false)
    keys.current.clear()
  }
  function change(index: number, next?: readonly Application[]) {
    if (!engine.current || restoring) return
    engine.current.change(index, next)
    state.showCoats = true
    state.changes++
    paint((v) => v + 1)
  }
  function open(id: FinishId | undefined) {
    if (!id || !ready || restoring) return
    if (state.pending?.id === id && desk.graph.save().source.id === id) {
      returnToMaterial(desk.editor)
      return
    }
    const file = state.files[id] ?? finishes[id].source
    if (!desk.load(file)) {
      error(desk.message)
      return
    }
    const focus = finishes[id].focus
    if (desk.state.calls.some((c) => c.options.as === focus)) desk.select(focus)
    state.pending = { id, original: desk.state.digest }
    returnToMaterial(desk.editor)
  }
  async function restore() {
    const yard = engine.current
    if (!yard || restoring) return
    baking.current?.terminate()
    baking.current = undefined
    refine(false)
    resetting(true)
    setStatus('원래 재질을 불러오는 중…')
    try {
      await yard.prepare({})
      if (engine.current !== yard) return
      yard.resetCoats()
      for (const index of state.bases.keys()) yard.place(yard.targets[index])
      state.bases.clear()
      state.showCoats = true
      state.changes++
      state.files = {}
      state.edits = {}
      edited(false)
      state.pending = undefined
      if (canvas.current) canvas.current.dataset.pose = ''
    } catch (e) {
      if (engine.current === yard) error(String(e))
    } finally {
      if (engine.current === yard) {
        setStatus('')
        resetting(false)
      }
    }
  }
  function command(code: string) {
    if (code === 'KeyV') state.showCoats = !state.showCoats
    else if (code === 'KeyB') {
      const selection = engine.current?.pick()
      pin(pinned ? undefined : selection)
      if (selection) hide(false)
    } else if (code === 'KeyR') state.rain = !state.rain
    else if (code === 'KeyL') state.dark = !state.dark
    else if (code === 'KeyC') state.channel = (state.channel + 1) % 4
    else if (code === 'KeyE') open(engine.current?.hit())
    else if (code === 'KeyH') hide((h) => !h)
    else if (code === 'KeyF') {
      state.immersive = !state.immersive
      expand(state.immersive)
    } else if (code === 'Escape' && pinned && !hidden) pin(undefined)
    else if (code === 'Escape') {
      hide(false)
      menu(false)
      state.immersive = false
      expand(false)
    } else if (code === 'KeyT') go(titles[0])
    else if (/^Digit[0-9]$/.test(code)) go(stopForKey(code.slice(-1)))
    else return
    paint((v) => v + 1)
  }
  const actions = useRef(command)
  actions.current = command
  useEffect(() => {
    const el = canvas.current!
    let disposed = false,
      frame = 0
    let yard: Yard
    const resize = () => yard.resize(el.clientWidth, el.clientHeight)
    mark(false)
    resetting(false)
    refine(false)
    setStatus('안뜰을 여는 중…')
    let dirty = true,
      time = 0,
      inspect = 0,
      shown = 0
    const held = keys.current
    const axis = (positive: string, negative: string) =>
      Number(held.has(positive)) - Number(held.has(negative))
    const release = () => {
      held.clear()
      stick.current = { x: 0, y: 0 }
      dirty = true
    }
    function key(e: KeyboardEvent) {
      if (
        e.type === 'keydown' &&
        e.target instanceof Element &&
        e.target.matches('.cw-coats input, .cw-coats select') &&
        (e.target.matches('input[type=search]') ||
          /^Arrow/.test(e.code) ||
          (e.target instanceof HTMLSelectElement && e.code !== 'Escape'))
      )
        return
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || desk.editor.activeTab.id !== owner)
        return
      if (
        !/^(Key[WASDRLCEHFTQVB]|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Digit[0-9]|Escape)$/.test(
          e.code,
        )
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (e.type === 'keydown') {
        held.add(e.code)
        if (!e.repeat) actions.current(e.code)
      } else held.delete(e.code)
      dirty = true
    }
    const owner = desk.editor.activeTab.id
    const onResize = new ResizeObserver(() => {
      resize()
      dirty = true
    })
    const tick = (now: number) => {
      if (disposed) return
      const dt = time ? Math.min(0.1, (now - time) / 1000) : 0
      time = now
      const { pose } = state
      const forward = axis('KeyW', 'KeyS') - stick.current.y,
        right = axis('KeyD', 'KeyA') + stick.current.x
      const horiz = axis('ArrowRight', 'ArrowLeft'),
        vert = axis('ArrowUp', 'ArrowDown')
      walk(pose, yard.blocks, forward, right, dt, held.has('ShiftLeft') || held.has('ShiftRight'))
      turn(pose, horiz * dt * 1.7, vert * dt * 1.36)
      const a = state.wet,
        b = state.night,
        dry = held.has('KeyQ')
      state.time += dt
      state.wet = approach(a, Number(state.rain), dt)
      state.night = approach(b, Number(state.dark), dt * 2)
      const stamp = JSON.stringify([
        pose,
        state.channel,
        state.wet,
        state.night,
        dry,
        state.rain,
        state.showCoats,
        state.changes,
      ])
      if (dirty || stamp !== el.dataset.pose || (state.rain && !dry)) {
        yard.draw(pose, {
          showCoats: state.showCoats,
          time: state.time,
          wet: dry ? 0 : state.wet,
          rain: dry ? 0 : Number(state.rain),
          channel: state.channel,
          night: state.night,
        })
        dirty = false
        el.dataset.pose = stamp
        el.dataset.wet = String(state.wet)
        shown++
      }
      if (shown && (inspect === 0 || now - inspect > 125)) {
        aim(yard.pick())
        inspect = now
        shown = 0
      }
      frame = requestAnimationFrame(tick)
    }
    async function launch() {
      try {
        yard = createYard(el, state.edits, state.local)
        engine.current = yard
        onResize.observe(el)
        resize()
        await yard.prepare()
        if (disposed) return
        replaySurfaces(yard, state.bases)
        resize()
        window.addEventListener('keydown', key, true)
        window.addEventListener('keyup', key, true)
        window.addEventListener('blur', release)
        tick(performance.now())
        mark(true)
        setStatus('')
        const pending = state.pending
        if (!pending) return
        if (!desk.state.valid) {
          error('연결되지 않은 입력이 있어 이전 표면을 유지합니다.')
          return
        }
        if (desk.state.digest === pending.original) return
        const id = pending.id,
          source = desk.graph.save()
        if (source.source.id !== id) {
          error('다른 선언이 열려 있어 기존 재질을 유지합니다.')
          state.pending = undefined
          return
        }
        setStatus(finishes[id].title + ' · 변경한 표면을 굽는 중…')
        state.files[id] = source
        const digest = desk.state.digest
        const worker = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' })
        baking.current = worker
        const failed = (message: string) => {
          if (baking.current !== worker) return
          worker.terminate()
          baking.current = undefined
          refine(false)
          error(message)
          setStatus('')
        }
        worker.onerror = () => {
          failed('재질 계산을 시작하지 못했습니다.')
        }
        worker.onmessage = ({ data }) => {
          if (disposed || baking.current !== worker) return
          setStatus('')
          if (data.error) return failed(data.error)
          yard.apply(id, data)
          dirty = true
          refine(Boolean(data.preview))
          state.edits[id] = data
          if (data.preview) return
          pending.original = digest
          baking.current = undefined
          worker.terminate()
          edited(true)
        }
        worker.postMessage({ source, extent: finishes[id].extent, inputs: desk.inputs })
      } catch (e) {
        if (!disposed) {
          error(String(e))
          setStatus('')
        }
      }
    }
    const delay = requestAnimationFrame(() => {
      void launch()
    })
    return () => {
      disposed = true
      cancelAnimationFrame(delay)
      cancelAnimationFrame(frame)
      onResize.disconnect()
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
      window.removeEventListener('blur', release)
      release()
      baking.current?.terminate()
      baking.current = undefined
      yard?.dispose()
      engine.current = undefined
    }
  }, [desk, state])
  const pointer = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const gl = engine.current
  const element = (
    <section
      className={'courtyard' + (immersive ? ' wide' : '') + (hidden ? ' clear' : '')}
      aria-label="비의 공방"
      data-surface={target}
      data-part={picked?.part}
      data-coats={state.showCoats}
      data-placements={state.bases.size}
      data-ready={ready}
      data-revision={revision}
      data-refining={refining}
    >
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="안뜰 산책"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.focus()
          e.currentTarget.setPointerCapture(e.pointerId)
          pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          const p = pointer.current
          if (!p || e.pointerId !== p.id) return
          const dx = e.clientX - p.x,
            dy = e.clientY - p.y
          p.x = e.clientX
          p.y = e.clientY
          turn(state.pose, dx * 0.005, -dy * 0.005)
        }}
        onPointerUp={() => {
          pointer.current = undefined
        }}
        onDoubleClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const picked = gl?.hit(
            ((e.clientX - r.left) / r.width) * 2 - 1,
            1 - ((e.clientY - r.top) / r.height) * 2,
          )
          if (picked) open(picked)
        }}
        onPointerCancel={() => (pointer.current = undefined)}
      />
      {refining && (
        <div className="cw-refine" role="status">
          미리보기 · 고해상도 계산 중
        </div>
      )}
      {status && <div className="cw-status">{status}</div>}
      {fault && (
        <button className="cw-status" role="alert" onClick={() => error('')}>
          {fault} <X />
        </button>
      )}
      <div className="cw-controls">
        <div className="cw-head">
          <button className="cw-place" aria-expanded={panel} onClick={() => menu(!panel)}>
            <Footprints /> {state.area}
            <ChevronDown />
          </button>
          {panel && (
            <div className="cw-menu">
              {Object.keys(closeups).map((name) => (
                <button key={name} onClick={() => go(name)}>
                  <Scan /> {name}
                </button>
              ))}
              {titles.map((name, i) => (
                <button key={name} onClick={() => go(name)}>
                  <kbd>{(i + 1) % 10}</kbd>
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="cw-tools">
            <button
              onClick={() => command('KeyV')}
              aria-pressed={state.showCoats}
              aria-label="사용 흔적"
              title="모든 부품의 사용 흔적 켜기 · 끄기"
            >
              <Blend /> <span>{state.showCoats ? '흔적' : '바탕만'}</span> <kbd>V</kbd>
            </button>
            <button onClick={() => command('KeyR')} aria-pressed={state.rain} aria-label="비">
              <CloudRain /> 비 <kbd>R</kbd>
            </button>
            <button onClick={() => command('KeyL')} aria-pressed={state.dark} aria-label="저녁">
              {state.dark ? <Moon /> : <Sun />} {state.dark ? '저녁' : '낮'} <kbd>L</kbd>
            </button>
            <button
              onClick={() => command('KeyC')}
              aria-label="채널"
              title="조명 · 바탕색 · 법선 · 거칠기"
            >
              <Layers />
              채널 · {options[state.channel]}
              <kbd>C</kbd>
            </button>
            <button
              onClick={() => command('KeyF')}
              aria-label={immersive ? '에디터 표시' : '화면 채우기'}
            >
              {immersive ? <Minimize /> : <Maximize />}
            </button>
          </div>
        </div>
        <div className="cw-aim" />
        <div
          className="cw-stick"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const r = e.currentTarget.getBoundingClientRect()
            const x = (e.clientX - r.left - r.width / 2) / 42,
              y = (e.clientY - r.top - r.height / 2) / 42
            stick.current = { x, y }
            e.currentTarget.style.setProperty('--x', Math.max(-1, Math.min(1, x)) * 29 + 'px')
            e.currentTarget.style.setProperty('--y', Math.max(-1, Math.min(1, y)) * 29 + 'px')
          }}
          onLostPointerCapture={(e) => {
            stick.current = { x: 0, y: 0 }
            e.currentTarget.removeAttribute('style')
          }}
        >
          <i />
        </div>
        <div className="cw-foot">
          <span className="cw-hint">
            <kbd>WASD</kbd> 걷기　 드래그 둘러보기　 <kbd>Q</kbd> 누르는 동안 건조
          </span>
          {pinned && (
            <CoatingControls
              target={pinned}
              edits={state.local}
              change={change}
              open={open}
              close={() => pin(undefined)}
              disabled={restoring}
            >
              {gl && (
                <SurfaceAssignment
                  key={pinned.index}
                  desk={desk}
                  target={pinned}
                  yard={gl}
                  saved={state.bases}
                  layers={state.local.get(pinned.index) ?? pinned.layers}
                  disabled={restoring}
                  changed={() => {
                    state.changes++
                    paint((v) => v + 1)
                  }}
                />
              )}
            </CoatingControls>
          )}
          <div className="cw-selection">
            {target && (
              <button
                title="가운데 조준한 표면의 함수 열기 · 표면 더블클릭"
                className="cw-open"
                onClick={() => open(target)}
              >
                <Scan />
                {finishes[target].title} <span>함수 열기</span>
                <kbd>E</kbd>
                <ArrowUpRight />
              </button>
            )}
            {subject && (
              <button
                className="cw-part"
                onClick={() => command('KeyB')}
                aria-expanded={!!pinned}
                title="조준한 부품의 흔적 조절"
              >
                {parts[subject.part].title} · 흔적 <kbd>B</kbd>
              </button>
            )}
          </div>
          <div className="cw-end">
            {(changed ||
              state.bases.size > 0 ||
              state.local.size > 0 ||
              Object.keys(state.files).length > 0) && (
              <button title="원본 재질 모두 복원" disabled={restoring} onClick={() => void restore()}>
                <RotateCcw />
                원복
              </button>
            )}
            <button aria-label="조작 숨기기" onClick={() => hide(true)}>
              <Eye />
              <kbd>H</kbd>
            </button>
          </div>
        </div>
      </div>
      {hidden && (
        <button aria-label="조작 보기" className="cw-show" onClick={() => hide(false)}>
          <Eye />
        </button>
      )}
    </section>
  )
  return (
    <>
      <div ref={slot} className="cw-slot" />
      {createPortal(element, host)}
    </>
  )
}
