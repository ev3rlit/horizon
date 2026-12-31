import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRenderer, type RenderView } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { bindings, defaults, type Signal } from './render'
import { scans, type Shot } from './scans'
import './style.css'

const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x))
const initial = new URLSearchParams(location.search)
const forced = initial.get('api')
const t = Number(initial.get('phase') ?? defaults.phase)
const home = { travel: 0, dx: 0, dy: 0, zoom: 1, sunSide: 1, ...defaults }
const startInFilm = initial.get('quality') === 'film'
const initialShot: Shot = initial.get('view') === '2' ? 1 : 0
const closeUp = initial.get('detail') === '1'
const samples = clamp(Math.trunc(Number(initial.get('samples'))) || 32, 1, 128)

const PrintView = lazy(() => import('./print-view'))
const HybridView = lazy(() => import('./hybrid-view'))
export function SpatialScan({ editor = false }: { editor?: boolean }) {
  const [lighting, setLighting] = useState(
    ['direct', 'hybrid', 'virtual'].includes(initial.get('renderer') ?? ''),
  )
  const [printing, setPrinting] = useState(initial.get('quality') === 'path')
  const [selection, setSelection] = useState<Shot>()
  function leaveLighting(shot: Shot, print: boolean) {
    setSelection(shot)
    setLighting(false)
    setPrinting(print)
  }
  if (lighting)
    return (
      <Suspense fallback={<div className="spatial-scan">조명 화면을 여는 중…</div>}>
        <HybridView
          initialShot={selection}
          editor={editor}
          onLive={(shot) => leaveLighting(shot, false)}
          onClose={(shot) => leaveLighting(shot, true)}
        />
      </Suspense>
    )
  return printing ? (
    <Suspense fallback={<div className="spatial-scan">촬영 문서를 여는 중…</div>}>
      <PrintView shot={selection ?? initialShot} onClose={() => setPrinting(false)} />
    </Suspense>
  ) : (
    <LiveScan
      shot={selection ?? initialShot}
      onLighting={(shot) => {
        setSelection(shot)
        setLighting(true)
      }}
      editor={editor}
      onPrint={(shot) => {
        setSelection(shot)
        setPrinting(true)
      }}
    />
  )
}

function LiveScan({
  editor,
  shot,
  onPrint,
  onLighting,
}: {
  editor: boolean
  shot: Shot
  onPrint: (shot: Shot) => void
  onLighting: (shot: Shot) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const timeline = useRef<HTMLInputElement>(null)
  const meter = useRef<HTMLOutputElement>(null)
  const motion = useRef({
    ...home,
    phase: Number.isFinite(t) ? clamp(t, 0, 1) : defaults.phase,
    shot,
    paused: startInFilm || initial.get('still') === '1',
    film: startInFilm,
  })
  const state = motion.current
  const [ui, setUi] = useState({ ...state })
  const [panel, edit] = useState(false)
  const [clean, hide] = useState(initial.get('clean') === '1')
  const [ready, loaded] = useState(false)
  const [error, fail] = useState('')
  const [api, setApi] = useState('')
  function change(p: Partial<typeof state>) {
    Object.assign(state, p)
    setUi({ ...state })
  }
  function select(shot: Shot) {
    change({ ...home, shot })
    const url = new URL(location.href)
    url.searchParams.set('view', String(shot + 1))
    history.replaceState(history.state, '', url.href)
  }
  function toggleFilm() {
    change({ film: !state.film, paused: true })
  }
  function flipSun() {
    if (state.film) change({ sunSide: -state.sunSide, paused: true })
  }
  useEffect(() => {
    const el = ref.current!
    const events = new AbortController()
    let pointer: number | undefined
    let raf = 0,
      dead = false
    let dispose = () => {}
    el.onpointerdown = (e) => {
      pointer = e.pointerId
      el.setPointerCapture(e.pointerId)
      el.focus()
    }
    el.onlostpointercapture = () => {
      pointer = undefined
    }
    el.onpointermove = (e) => {
      if (e.pointerId !== pointer) return
      state.dx = clamp(state.dx - e.movementX * 0.003, -0.72, 0.72)
      state.dy = clamp(state.dy + e.movementY * 0.002, -0.4, 0.58)
    }
    el.onwheel = (e) => {
      e.preventDefault()
      state.zoom = clamp(state.zoom * Math.exp(-e.deltaY * 0.0009), 0.8, 1.56)
    }
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          edit(false)
          hide(false)
          el.focus()
          return
        }
        if (e.target instanceof HTMLInputElement || e.metaKey || e.altKey || e.ctrlKey) return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          change({
            phase: clamp(state.phase + (e.key === 'ArrowLeft' ? -0.05 : 0.05), 0, 1),
            paused: true,
          })
          return
        }
        if (e.repeat) return
        switch (e.code) {
          case 'Digit1':
            select(0)
            break
          case 'Digit2':
            select(1)
            break
          case 'Space':
            e.preventDefault()
            change({ paused: !state.paused })
            break
          case 'KeyH':
            hide((x) => !x)
            break
          case 'KeyG':
            change({ gain: state.gain ? 0 : 1 })
            break
          case 'KeyE':
            hide(false)
            edit((x) => !x)
            break
          case 'KeyF':
            toggleFilm()
            break
          case 'KeyL':
            flipSun()
            break
          case 'KeyR':
            change(home)
            break
        }
      },
      { signal: events.signal },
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
      const signal: Signal = { ...defaults }
      const renderer = createRenderer({ device, modules: bindings(signal) })
      dispose = () => {
        renderer.dispose()
        device.dispose()
      }
      setApi(device.capabilities.backend)
      el.dataset.api = device.capabilities.backend
      let view: RenderView | undefined
      let last = 0,
        prev = '',
        submitted = '',
        active = -1,
        integrated = 0,
        width = 0,
        height = 0,
        count = 0
      const tick = () => {
        raf = requestAnimationFrame((stamp) => void draw(stamp).catch(onError))
      }
      async function draw(stamp: number) {
        if (dead) return
        const dt = last ? Math.min(0.15, (stamp - last) / 1000) : 0
        last = stamp
        if (!state.paused) {
          const advance = dt / scans[state.shot].duration
          state.phase = (state.phase + advance) % 1
          state.travel = (state.travel + advance) % 2
        }
        const { shot, dx, dy, zoom, phase, gain, density, paused, film, sunSide } = state
        const target = film && paused ? samples : 1
        const scan = scans[shot]
        const ratio = Math.min(
          devicePixelRatio,
          Math.sqrt((film ? 9000000 : 2600000) / Math.max(el.clientWidth * el.clientHeight, 1)),
        )
        const size: [number, number] = [
          Math.max(2, Math.round(el.clientWidth * ratio)),
          Math.max(2, Math.round(el.clientHeight * ratio)),
        ]
        const travel = Math.sin(Math.PI * state.travel)
        const mode = shot + (film ? scans.length : 0)
        const key = [mode, dx, dy, zoom, travel, ...size].join()
        const revision = [key, phase, gain, density, paused, sunSide].join()
        if (revision !== submitted || !paused) integrated = 0
        if (integrated >= target) {
          tick()
          return
        }
        Object.assign(signal, { phase, gain, density, sunSide, sample: integrated })
        if (key !== prev || !view) {
          const camera = {
            ...scan.camera(size[0] / size[1], dx, dy, zoom, travel, closeUp),
            ...(film && { aperture: 2, iso: 120, shutter: 1 / 32 }),
          }
          if (!view || mode !== active) {
            const content = {
              size,
              camera,
              document: film ? scan.film : scan.document,
              world: scan.world(film),
            }
            if (!view) view = await renderer.view({ id: 'survey', ...content })
            else await view.update(content)
            active = mode
            last = 0
          } else
            await view.update({ camera, ...(width !== size[0] || height !== size[1] ? { size } : {}) })
          if (dead) return
          width = size[0]
          height = size[1]
          prev = key
        }
        view.render({
          time: phase * scan.duration,
          delta: paused ? 0 : dt,
          cut: film && integrated === 0,
        })
        if (paused) await device.idle()
        if (dead) return
        submitted = revision
        integrated++
        if (meter.current) meter.current.value = integrated + ' / ' + target
        Object.assign(el.dataset, {
          quality: film ? 'film' : 'live',
          sunSide: String(sunSide),
          playing: String(!paused),
          samples: String(integrated),
          view: String(shot + 1),
          phase: String(phase),
          gain: String(gain),
          density: String(density),
          frame: String(++count),
        })
        if (timeline.current) timeline.current.value = String(phase)
        if (count === 1) loaded(true)
        tick()
      }
      await draw(performance.now())
    }
    void start().catch(onError)
    return () => {
      dead = true
      events.abort()
      cancelAnimationFrame(raf)
      dispose()
      el.onwheel = el.onpointermove = el.onpointerdown = el.onlostpointercapture = null
    }
  }, [state])
  return (
    <div className="spatial-scan">
      <canvas
        ref={ref}
        tabIndex={0}
        aria-label="공간 스캔 · 드래그 회전, 휠 확대, 두 번 눌러 편집"
        onDoubleClick={() => {
          hide(false)
          edit(true)
        }}
      />
      {!ready && !error && <span className="scan-boot">EVERLIGHT　/　SPATIAL SCAN</span>}
      {error && <pre role="alert">{error}</pre>}
      {!clean && (
        <div className="scan-tools">
          {panel && (
            <section>
              <strong>
                {scans[ui.shot].name}　/　{api}
              </strong>
              <small>
                {scans[ui.shot].id}.ts　·　{ui.film ? 'filmSurfaces.ts' : 'render.ts / scan_field'}
              </small>
              <button aria-pressed={ui.film} onClick={toggleFilm}>
                고화질 렌더 (F)
              </button>
              <button onClick={() => onLighting(ui.shot)}>하이브리드 조명</button>
              <button onClick={() => onPrint(ui.shot)}>패스 트레이싱 비교</button>
              {ui.film && (
                <>
                  <small>
                    멈추면 누적 촬영　
                    <output ref={meter}>
                      {ref.current?.dataset.samples ?? 0} / {ui.paused ? samples : 1}
                    </output>
                  </small>
                  <button aria-pressed={ui.sunSide < 0} onClick={flipSun}>
                    햇빛 좌우 전환 (L)
                  </button>
                </>
              )}
              {(
                [
                  ['gain', '신호 강도', 0, 1.5],
                  ['density', '선 밀도', 0.5, 2],
                ] as const
              ).map(([k, name, min, max]) => (
                <label key={k}>
                  {name}
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={0.05}
                    value={ui[k]}
                    onChange={(e) => change({ [k]: +e.target.value })}
                  />
                  {ui[k].toFixed(2)}
                </label>
              ))}
              <small>
                드래그 회전 · 휠 확대 · ← → 스캔 이동
                <br />G 신호 비교 · H 화면 정리 · R 원복
              </small>
              <div>
                <button onClick={() => change(home)}>원복</button>
                <button onClick={() => hide(true)}>화면 정리</button>
                {editor && <a href="./?project=open">목록</a>}
              </div>
            </section>
          )}
          <nav aria-label="장면과 재생">
            {scans.map((s, i) => (
              <button
                key={s.id}
                title={s.name}
                aria-label={s.name}
                aria-pressed={ui.shot === i}
                onClick={() => select(i as Shot)}
              >
                0{i + 1}
              </button>
            ))}
            <button
              aria-label={ui.paused ? '재생' : '일시 정지'}
              onClick={() => change({ paused: !state.paused })}
            >
              {ui.paused ? '▶' : 'Ⅱ'}
            </button>
            <input
              ref={timeline}
              aria-label="스캔 진행률"
              type="range"
              min="0"
              max="1"
              step=".001"
              defaultValue={state.phase}
              onChange={(e) => change({ phase: +e.target.value, paused: true })}
              onPointerUp={(e) => e.currentTarget.blur()}
            />
            <button
              title="신호 편집 (E)"
              aria-label="신호 편집"
              aria-expanded={panel}
              onClick={() => edit(!panel)}
            >
              ☷
            </button>
          </nav>
        </div>
      )}
    </div>
  )
}
