import root from './red-mesa.world.json?raw'
import truck from '../../procedural-modeling/pickup/talus.model.json?raw'
import { useEffect, useState, useRef } from 'react'
import {
  CarFront,
  Undo2,
  Redo2,
  Download,
  FolderOpen,
  SlidersHorizontal,
  RotateCcw,
  EyeOff,
  Play,
  Square,
  Sun,
  Sunset,
  Route,
  ArrowLeft,
} from 'lucide-react'
import { connect, type Connection } from '../../procedural-modeling/pickup/viewport'
import { worldAllocations, type WorldAllocations } from '@everlight/procedural-world/host'
import { fields, openCourse, type Course, type Control } from './drive'
import { views, type Shot } from './camera'
import './project.css'

const shortcuts: Record<string, string> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
}
const params = new URLSearchParams(location.search)
const api =
  params.get('api') === 'webgl2' || (!params.has('api') && !navigator.gpu) ? 'webgl2' : 'webgpu'
const download = (value: string, name: string) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([value], { type: 'application/json' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
type Job = (c: Course) => void
function note(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
const label = {
  manual: '직접 운전',
  tour: '왕복 시승',
  braking: '제동 중',
  park: '대기',
  replay: '기록 재생',
}
const info = (c: Course) => ({
  ...c.status(),
  collision: c.drive().state().mode === 'collision',
  ...fields(c.doc.recipe),
  stationary: c.stationary(),
  shot: c.shot(),
  matte: c.active().matte,
  length: c.active().land.main.length,
  undo: c.doc.canUndo,
  redo: c.doc.canRedo,
  seed: c.doc.recipe.seed,
})
export function Project({ editor = false }: { editor?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    file = useRef<HTMLInputElement>(null)
  const session = useRef<ReturnType<typeof start> | undefined>(undefined)
  const [ui, draw] = useState<ReturnType<typeof info>>()
  const [error, setError] = useState(''),
    [busy, setBusy] = useState('붉은 고원을 생성하고 있습니다')
  const [panel, open] = useState(editor),
    [clean, hide] = useState(params.has('clean'))
  const [selected, select] = useState(''),
    [draft, mark] = useState<{ key: Control; value: number }>()
  function start(el: HTMLCanvasElement) {
    let course: Course | undefined,
      connection: Connection | undefined,
      budget: WorldAllocations | undefined
    let done = false,
      inFlight = false,
      id = 0,
      last = 0,
      pending = true,
      failed = false,
      paused = false
    let job: Job | undefined,
      nextFile: string | undefined,
      preview: { key: Control; value: number } | undefined
    let token = 0
    let pointer = -1
    function dispose() {
      course?.dispose()
      if (budget) budget.device.dispose()
      else connection?.device.dispose()
      budget = undefined
      course = undefined
      connection = undefined
    }
    function queue(action: Job = () => {}, loading = '') {
      if (done || failed) return
      token++
      job = action
      pending = true
      preview = undefined
      mark(undefined)
      setError('')
      setBusy(loading)
    }
    const stop = () => {
      if (course && course.mode() !== 'park') queue((c) => c.stop())
    }
    function keyboard(e: KeyboardEvent) {
      if (done || !course || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLInputElement && e.code.startsWith('Arrow')) return
      const key = shortcuts[e.code]
      if (key) {
        e.preventDefault()
        if (e.type === 'keyup') {
          course.held.delete(key)
          return
        }
        if (!e.repeat) {
          course.manual()
          course.held.add(key)
        }
        return
      }
      if (e.type === 'keyup' || e.repeat) return
      if (e.code === 'Space') {
        e.preventDefault()
        queue((c) => c.stop())
      }
      if (e.code === 'KeyH') hide((v) => !v)
      if (e.code === 'KeyR') queue((c) => c.reverse())
      if (e.code === 'Escape') {
        hide(false)
        queue()
      }
      if (e.code === 'KeyC')
        queue((c) => {
          const list = Object.keys(views) as Shot[]
          c.view(list[(list.indexOf(c.shot()) + 1) % list.length])
        })
    }
    const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
    async function animate(now: number) {
      if (done || failed) return
      inFlight = true
      try {
        if (!connection) {
          connection = await connect(el, api)
          if (done) return
          budget = worldAllocations(connection.device)
          el.dataset.adapter = connection.adapter
          void connection.device.lost.then((reason) => {
            if (!done) {
              failed = true
              el.dataset.phase = 'error'
              setError('그래픽 장치 연결이 중단됐습니다. ' + reason)
            }
          })
        }
        if (!course || nextFile) {
          const original = course
          try {
            course = openCourse(connection.device, nextFile ?? root, truck, params.has('matte'), budget)
            original?.dispose()
            select('')
            if (params.has('shot') && Object.hasOwn(views, params.get('shot')!))
              course.view(params.get('shot') as Shot)
          } catch (e) {
            if (!original) throw e
            setError(note(e))
          } finally {
            nextFile = undefined
          }
          pending = true
        }
        if (!course) return
        const c = course
        const w = el.clientWidth,
          h = el.clientHeight
        const scale = params.has('native') ? 1 : Math.min(1.5, devicePixelRatio, 1920 / w, 1080 / h)
        const width = Math.max(2, Math.round(w * scale)),
          height = Math.max(2, Math.round(h * scale))
        if (el.width !== width || el.height !== height) {
          el.width = width
          el.height = height
          pending = true
        }
        const changed = pending,
          stamp = token,
          action = job,
          trial = preview
        job = undefined
        pending = false
        preview = undefined
        let setup = c.active()
        if (changed) {
          el.dataset.phase = 'preparing'
          try {
            action?.(c)
            setup = trial ? c.edit(trial.key, trial.value, true) : c.active()
          } catch (e) {
            setError(note(e))
            setup = c.active()
          }
        }
        const delta = last ? Math.max(0, now - last) * 0.001 : 0
        last = now
        const live = () => !done && !paused && !failed && stamp === token
        if (!changed && !(await c.advance(delta, live, yieldTurn))) return
        if (!live()) return
        const seen = await c.draw([width, height], changed, setup, live)
        if (!seen || done) return
        if (changed) last = performance.now()
        const stats = info(c)
        Object.assign(el.dataset, {
          phase: seen.quality,
          api,
          matte: String(stats.matte),
          frame: String(seen.device) + '/' + seen.seq,
          size: width + 'x' + height,
          publication: String(seen.publication),
          tick: String(seen.tick),
          seq: String(seen.seq),
          step: String(stats.step),
          shot: stats.shot,
          contacts: c
            .drive()
            .state()
            .contacts.map((t) => t.surface)
            .join(','),
          speed: String(stats.speed),
          mode: stats.mode,
          bed: String(stats.bed),
          bend: String(stats.bend),
          sky: stats.sky,
          garage: stats.garage,
          instanceCount: String(seen.instances),
          camera: JSON.stringify(seen.camera),
          cells: c.drive().cells().join(','),
          visits: JSON.stringify(c.visits()),
          memory: JSON.stringify(c.usage()),
          seed: String(stats.seed),
        })
        draw(stats)
        setBusy('')
      } catch (e) {
        failed = true
        el.dataset.phase = 'error'
        setBusy('')
        setError(note(e))
        console.error(e)
      } finally {
        inFlight = false
        if (done) dispose()
        else if (!failed && !paused) id = requestAnimationFrame(animate)
      }
    }
    const resize = () => {
      pending = true
    }
    const visibility = () => {
      paused = document.hidden
      last = 0
      if (paused) {
        cancelAnimationFrame(id)
        stop()
      } else if (!inFlight) id = requestAnimationFrame(animate)
    }
    const pick = (e: PointerEvent) => {
      if (!course || inFlight || pending) return
      const box = el.getBoundingClientRect()
      const hit = course.pick(
        (e.clientX - box.x) / box.width,
        (e.clientY - box.y) / box.height,
        box.width / box.height,
      )
      if (hit) {
        select(hit.path + ' · ' + hit.key.join('/'))
        hide(false)
        open(true)
      }
    }
    window.addEventListener('keydown', keyboard)
    window.addEventListener('keyup', keyboard)
    window.addEventListener('blur', stop)
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', visibility)
    el.addEventListener('pointerup', pick)
    id = requestAnimationFrame(animate)
    return {
      queue,
      load(text: string) {
        if (!text) {
          setError('빈 파일입니다.')
          return
        }
        if (text.trimStart().startsWith('{')) {
          let payload
          try {
            payload = JSON.parse(text)
          } catch {
            /* The world loader reports the source location. */
          }
          if (payload?.kind === 'red-mesa-drive') {
            queue((c) => c.play(payload), '주행 기록을 여는 중입니다')
            return
          }
        }
        nextFile = text
        queue(undefined, '월드 파일을 여는 중입니다')
      },
      begin() {
        pointer = token
      },
      change(key: Control, value: number) {
        mark({ key, value })
        if (pointer >= 0) {
          token++
          pending = true
          preview = { key, value }
          job = undefined
        } else queue((c) => c.edit(key, value))
      },
      commit(key: Control, value: number) {
        if (pointer >= 0) {
          pointer = -1
          queue((c) => c.edit(key, value), '변경을 확인하고 있습니다')
        }
      },
      cancel() {
        pointer = -1
        queue()
      },
      close() {
        done = true
        cancelAnimationFrame(id)
        if (!inFlight) dispose()
        window.removeEventListener('keydown', keyboard)
        window.removeEventListener('keyup', keyboard)
        window.removeEventListener('blur', stop)
        window.removeEventListener('resize', resize)
        document.removeEventListener('visibilitychange', visibility)
        el.removeEventListener('pointerup', pick)
      },
    }
  }
  useEffect(() => {
    const s = start(canvas.current!)
    session.current = s
    return () => s.close()
  }, [])
  const run = (action: Job, message = '') => session.current?.queue(action, message)
  const slider = (
    key: 'bend' | 'bed',
    name: string,
    min: number,
    max: number,
    step: number,
    unit: string,
  ) => {
    const value = draft?.key === key ? draft.value : (ui?.[key] ?? min)
    return (
      <label>
        {name}
        <output>
          {value} {unit}
        </output>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={name}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            session.current?.begin()
          }}
          onChange={(e) => session.current?.change(key, +e.target.value)}
          onPointerUp={(e) => session.current?.commit(key, +e.currentTarget.value)}
          onPointerCancel={() => session.current?.cancel()}
        />
      </label>
    )
  }
  return (
    <main className="red-mesa">
      <canvas ref={canvas} tabIndex={0} data-phase="opening" aria-label="붉은 고원 주행 화면" />
      {busy && !clean && <div className="rm-message">{busy}</div>}
      {error && (
        <div className="rm-message" role="alert">
          {error}
        </div>
      )}
      {!clean && ui && (
        <>
          <header>
            {editor && (
              <a href="./" aria-label="에디터 목록">
                <ArrowLeft />
              </a>
            )}
            <strong>RED MESA</strong>
            <span>{(ui.length / 1000).toFixed(2)} km</span>
            <button onClick={() => open(!panel)} aria-pressed={panel}>
              <SlidersHorizontal />
              월드 편집
            </button>
            <button title="화면 숨기기 (H)" aria-label="화면 숨기기" onClick={() => hide(true)}>
              <EyeOff />
            </button>
          </header>
          {panel && (
            <aside>
              <div className="rm-row">
                <b>붉은 고원</b>
                <button
                  title="되돌리기"
                  aria-label="되돌리기"
                  disabled={!ui.stationary || !ui.undo}
                  onClick={() => run((c) => c.edit('undo', 0))}
                >
                  <Undo2 />
                </button>
                <button
                  title="다시 실행"
                  aria-label="다시 실행"
                  disabled={!ui.stationary || !ui.redo}
                  onClick={() => run((c) => c.edit('redo', 0))}
                >
                  <Redo2 />
                </button>
              </div>
              {selected && <code>{selected}</code>}
              {!ui.stationary && (
                <button onClick={() => run((c) => c.stop())}>
                  <Square />
                  정차 후 편집
                </button>
              )}
              <fieldset disabled={!ui.stationary}>
                {slider('bend', '첫 굽이 이동', 0, 12, 1, 'm')}
                {slider('bed', '적재함 길이', 1580, 2080, 10, 'mm')}
                <button
                  aria-pressed={ui.garage === 'sand'}
                  onClick={() => run((c) => c.edit('garage', ui.garage === 'sand' ? 'oxide' : 'sand'))}
                >
                  정비소 문 · {ui.garage === 'sand' ? '모래색' : '적갈색'}
                </button>
                <button
                  aria-pressed={ui.sky === 'sunset'}
                  onClick={() => run((c) => c.edit('sky', ui.sky === 'day' ? 'sunset' : 'day'))}
                >
                  {ui.sky === 'day' ? <Sun /> : <Sunset />}
                  {ui.sky === 'day' ? '낮' : '석양'}
                </button>
              </fieldset>
              <button aria-pressed={ui.matte} onClick={() => run((c) => c.toggleFinish())}>
                차체 무광
              </button>
              <div className="rm-row">
                <button onClick={() => file.current?.click()}>
                  <FolderOpen />
                  열기
                </button>
                <button onClick={() => run((c) => download(c.pack(), 'red-mesa.world.json'))}>
                  <Download />
                  저장
                </button>
                <button
                  onClick={() => run((c) => download(JSON.stringify(c.take()), 'talus-drive.json'))}
                >
                  기록 저장
                </button>
              </div>
              <small>
                열기에서 같은 월드의 주행 기록을 다시 재생할 수 있습니다.
                <br />
                시드 {ui.seed} · {api === 'webgpu' ? 'WebGPU' : 'WebGL 2'}
              </small>
            </aside>
          )}
          <nav>
            {(Object.keys(views) as Shot[]).map((key) => (
              <button key={key} aria-pressed={ui.shot === key} onClick={() => run((c) => c.view(key))}>
                {views[key]}
              </button>
            ))}
          </nav>
          <footer>
            <div className="rm-speed">
              {Math.round(Math.abs(ui.speed) * 3.6)} <small>km/h</small>
              <em>
                {ui.gear === 'forward' ? 'D' : 'R'} · {ui.collision ? '충돌 정지' : label[ui.mode]}
              </em>
            </div>
            <div className="rm-drive">
              <div className="rm-row">
                <button onClick={() => run((c) => c.reset('replay'))}>
                  <Play />
                  12초 재생
                </button>
                <button onClick={() => run((c) => c.reset('tour'))}>
                  <Route />
                  왕복 시승
                </button>
                <button
                  className="rm-accent"
                  onClick={() => run((c) => (ui.mode === 'park' ? c.manual() : c.stop()))}
                >
                  {ui.mode === 'park' ? <CarFront /> : <Square />}
                  {ui.mode === 'park' ? '직접 운전' : '정차'}
                </button>
                <button aria-label="출발점" title="출발점" onClick={() => run((c) => c.reset())}>
                  <RotateCcw />
                </button>
              </div>
              <small>
                {ui.collision
                  ? 'R로 기어를 바꾸고 W로 빠져나오거나 출발점 버튼을 누르세요.'
                  : 'W A S D / 방향키　운전　　 Space　정차　　 R　기어　　 C　시점　　 H　화면'}
              </small>
            </div>
          </footer>
        </>
      )}
      <input
        hidden
        type="file"
        ref={file}
        accept=".json,.yaml"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) session.current?.load(await f.text())
        }}
      />
    </main>
  )
}
