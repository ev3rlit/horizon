import { useEffect, useRef, useState } from 'react'
import { createRenderer } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { defaults, bindings, filmDocument } from './render'
import { prints } from './print'
import { views, camera, rack } from './scene'
import './style.css'

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const params = new URLSearchParams(location.search)
const initial = views.findIndex((_, i) => String(i + 1) === params.get('view'))
const forced = params.get('api')

export function SpatialFui({ editor = false }: { editor?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const readout = useRef<HTMLSpanElement>(null)
  const motion = useRef({
    dx: 0,
    dy: 0,
    zoom: 1,
    shot: Math.max(0, initial),
    paused: params.has('still'),
    ...defaults,
  })
  const state = motion.current
  const [shot, setShot] = useState(state.shot)
  const [paused, pause] = useState(state.paused)
  const [error, fail] = useState('')
  const [ready, loaded] = useState(false)
  const [panel, open] = useState(false)
  const [api, setApi] = useState('')
  const [layers, setLayers] = useState({ ...defaults })
  function select(i: number) {
    Object.assign(state, { shot: i, dx: 0, dy: 0, zoom: 1 })
    setShot(i)
  }
  function stop() {
    state.paused = !state.paused
    pause(state.paused)
  }
  function change(p: Partial<typeof defaults>) {
    Object.assign(state, p)
    setLayers((prev) => ({ ...prev, ...p }))
  }
  useEffect(() => {
    const el = canvas.current!
    const signal = new AbortController()
    let raf = 0,
      dead = false
    let release = () => {}
    let mouse: number | undefined
    const drag = (e: PointerEvent) => {
      if (e.pointerId !== mouse) return
      state.dx = clamp(state.dx - e.movementX * 0.004, -0.78, 0.78)
      state.dy = clamp(state.dy + e.movementY * 0.004, -0.73, 0.73)
    }
    el.onpointerdown = (e) => {
      mouse = e.pointerId
      el.setPointerCapture(mouse)
    }
    el.onlostpointercapture = () => {
      mouse = undefined
    }
    el.onpointermove = drag
    el.onwheel = (e) => {
      e.preventDefault()
      state.zoom = clamp(state.zoom * Math.exp(-e.deltaY * 0.001), 0.65, 2.7)
    }
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          open(false)
          el.focus()
          return
        }
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target instanceof HTMLInputElement)
          return
        if (['1', '2', '3'].includes(e.key)) select(Number(e.key) - 1)
        if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          stop()
        }
        if (e.code === 'KeyE') open((x) => !x)
        if (e.code === 'KeyR') {
          select(state.shot)
          change(defaults)
        }
      },
      { signal: signal.signal },
    )
    const onError = (e: unknown) => {
      if (!dead) {
        console.error(e)
        fail(String(e))
      }
    }
    async function start() {
      const device = await (forced === 'webgl2'
        ? createWebGL2Device({ canvas: el })
        : createWebGPUDevice({ canvas: el }).catch((e) => {
            if (forced === 'webgpu') throw e
            return createWebGL2Device({ canvas: el })
          }))
      if (dead) {
        device.dispose()
        return
      }
      const renderer = createRenderer({ device, modules: bindings(state, () => state.shot) })
      release = () => {
        renderer.dispose()
        device.dispose()
      }
      setApi(device.capabilities.backend)
      el.dataset.api = device.capabilities.backend
      const size = (): [number, number] => [
        Math.max(2, Math.round(el.clientWidth * devicePixelRatio)),
        Math.max(2, Math.round(el.clientHeight * devicePixelRatio)),
      ]
      let dims = size()
      const pose = () => camera(state.shot, dims[0] / dims[1], state.dx, state.dy, state.zoom)
      const view = await renderer.view({
        id: 'film',
        document: filmDocument,
        world: rack(prints()),
        size: dims,
        camera: pose(),
      })
      let last = 0,
        clock = 0,
        frameCount = 0,
        prev = ''
      async function draw(stamp: number) {
        if (dead) return
        const dt = last ? Math.min(0.1, (stamp - last) / 1000) : 0
        last = stamp
        if (!state.paused) {
          clock += dt
          state.phase = (state.phase + dt / 5) % 1
        }
        const next = size()
        const resized = dims[0] !== next[0] || dims[1] !== next[1]
        dims = next
        const key = [state.shot, state.dx, state.dy, state.zoom, ...dims].join()
        const revision = [key, state.phase, state.strength, state.density, state.relief].join()
        if (state.paused && revision === el.dataset.revision && frameCount >= 2) {
          raf = requestAnimationFrame((t) => void draw(t).catch(onError))
          return
        }
        if (key !== prev) {
          await view.update({ camera: pose(), ...(resized ? { size: dims } : {}) })
          if (dead) return
          prev = key
        }
        view.render({ time: clock, delta: state.paused ? 0 : dt })
        if (state.paused) await device.idle()
        if (dead) return
        el.dataset.revision = revision
        el.dataset.frame = String(++frameCount)
        el.dataset.view = String(state.shot + 1)
        if (readout.current)
          readout.current.textContent = String(Math.floor(state.phase * 1000)).padStart(3, '0')
        if (frameCount === 2) loaded(true)
        raf = requestAnimationFrame((t) => void draw(t).catch(onError))
      }
      await draw(performance.now())
    }
    void start().catch(onError)
    return () => {
      dead = true
      cancelAnimationFrame(raf)
      signal.abort()
      release()
      el.onpointerdown = el.onpointermove = el.onlostpointercapture = el.onwheel = null
    }
  }, [state])
  return (
    <div className="spatial-fui">
      <canvas
        tabIndex={0}
        ref={canvas}
        aria-label="Spatial FUI · 드래그 회전, 휠 확대, 1–3 시점 전환"
        onDoubleClick={() => open(true)}
      />
      {!ready && !error && <span className="boot">EVERLIGHT / FUI</span>}
      {error && <pre role="alert">{error}</pre>}
      <div className="register" aria-hidden="true">
        {shot === 2 && (
          <span className="stamp">
            A / SURFACE
            <br />
            <br />
            FIELD
            <br />
            Y−2405
          </span>
        )}
        {shot === 1 && (
          <span className="repeat">
            IG　3BXE53
            <br />
            EXP-02　⌖
          </span>
        )}
        <span className="cross">+</span>
        <span className="telemetry">
          IG　 DCS 38XE53
          <br />
          EXP 0{shot + 1}　 /　
          <span ref={readout} />
        </span>
        <span className="index">⌜　{String(shot + 1).padStart(2, '0')}　⌟</span>
        <span className="ticks">▰▰▰</span>
      </div>
      <div className="tools">
        <nav aria-label="시점과 재생">
          {views.map((v, i) => (
            <button key={i} aria-pressed={i === shot} onClick={() => select(i)} title={v.name}>
              0{i + 1}
            </button>
          ))}
          <button onClick={stop} aria-label={paused ? '재생' : '일시 정지'}>
            {paused ? '▶' : 'Ⅱ'}
          </button>
          <button
            onClick={() => open(!panel)}
            aria-expanded={panel}
            title="E"
            aria-label="선과 재질 편집"
          >
            ☷
          </button>
        </nav>
        {panel && (
          <section>
            <strong>
              {views[shot].name}　/　{api}
            </strong>
            <small>render.ts · film.skin · signal</small>
            {shot === 1 && <small>01·03 시점에서 신호선을 확인할 수 있습니다.</small>}
            {(
              [
                ['density', '선 밀도', 3, 20, 1],
                ['strength', '신호 밝기', 0, 1.5, 0.05],
                ['relief', '법선 강도', 0.1, 1.4, 0.05],
              ] as const
            ).map(([k, label, min, max, step]) => (
              <label key={k} title={`signal.${k}`}>
                {label}{' '}
                <input
                  type="range"
                  disabled={shot === 1 && k !== 'relief'}
                  value={layers[k]}
                  min={min}
                  max={max}
                  step={step}
                  onChange={(e) => change({ [k]: +e.target.value })}
                />
                {layers[k]}
              </label>
            ))}
            <button
              onClick={() => {
                select(shot)
                change(defaults)
              }}
            >
              원복
            </button>
            {editor && <a href="./?project=open">예제 목록</a>}
          </section>
        )}
      </div>
    </div>
  )
}
