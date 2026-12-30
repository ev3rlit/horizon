import { useEffect, useMemo, useRef, useState } from 'react'
import { captureFrame, displayFilm, output, realtime } from '@everlight/rendering/offline'
import { createRenderer } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { printLook, hazeAt, amberPrint } from './print-look'
import { scanFrame, type ScanOptions } from './offline'
import { scanSizes as sizes, scanWebAPI } from './native'
import type { LiveOptions } from './trace-policy'
import type { Shot } from './scans'

const params = new URLSearchParams(location.search)
const forced = params.get('api')
const initialSPP = Math.min(256, Math.max(1, Math.trunc(Number(params.get('spp')) || 4)))
type View = 0 | 1 | 2
type Mode = 'raster' | 'cpu' | 'gpu' | 'live'
const initialMode = params.get('renderer')
const warmAtOpen = params.get('look') === 'amber'
const modeAtOpen: Mode =
  initialMode === 'gpu' || initialMode === 'live' || initialMode === 'cpu' ? initialMode : 'raster'

/** The editor and standalone page own the same frozen document. Rendering a new
 * CPU frame never overwrites the preceding image before the worker finishes. */
export default function PrintView({ shot, onClose }: { shot: Shot; onClose: () => void }) {
  const [view, select] = useState<View>(shot === 1 && params.get('detail') === '1' ? 2 : shot)
  const [edit, setEdit] = useState<ScanOptions>({}) // The unindexed 7.68 s still owns no history.
  const [mode, setMode] = useState<Mode>(modeAtOpen)
  const path = mode !== 'raster'
  const traced = mode === 'gpu' || mode === 'live'
  const [playing, play] = useState(modeAtOpen === 'live' && params.get('still') !== '1')
  const [raw, setRaw] = useState(false)
  const [features, setFeatures] = useState<LiveOptions>({
    hybrid: params.get('visibility') === 'raster',
    direct: ['direct', 'both'].includes(params.get('reuse') ?? ''),
    indirect: ['indirect', 'both'].includes(params.get('reuse') ?? ''),
    stabilize: params.get('resolve') === 'native',
  })
  const [spp, samples] = useState(initialSPP)
  const [target, setTarget] = useState(params.get('spp') === '256' ? 256 : 16)
  const worker = useRef<Worker | null>(null)
  const request = useRef(0)
  const time = edit.time ?? (edit.frame === undefined ? 7.68 : edit.frame / 24)
  const [ev, expose] = useState(warmAtOpen && view !== 0 ? -4 : 0)
  const [mist, setMist] = useState(false)
  const [warm, setWarm] = useState(warmAtOpen && view !== 0)
  const restore = () => {
    play(false)
    setRaw(false)
    setMist(false)
    setWarm(false)
    expose(0)
    setEdit({})
  }
  const [still, show] = useState<{
    width: number
    height: number
    radiance: Float64Array
    depth: Float64Array
    emission: Float64Array
    view: View
    rgb: Uint8Array
    viewKey: string
    sourceKey: string
    raw?: Float64Array
    api: string
    spp: number
    history?: number
    accepted?: number
    paths?: number
    key?: string
    edit?: ScanOptions
    mode?: Mode
    run?: number
    elapsed?: number
  }>()
  const [run, retry] = useState(0)
  const [status, report] = useState('')
  const [error, fail] = useState('')
  const gpu = useRef<HTMLCanvasElement>(null),
    cpu = useRef<HTMLCanvasElement>(null)
  const [width, height] = sizes[view]
  const frame = useMemo(
    () =>
      traced
        ? null
        : scanFrame(view === 0 ? 0 : 1, { size: [width, height], detail: view === 2, ...edit }),
    [traced, width, height, view, edit],
  )
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key.toLowerCase() === 'f') {
        play(false)
        setMode((v) => (v === 'cpu' ? 'raster' : 'cpu'))
      }
      if (e.key.toLowerCase() === 'r') restore()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])
  useEffect(() => {
    if (!still || !path || still.mode === 'live') return
    const canvas = cpu.current!
    // All scan cameras are fixed at f/2, ISO 120, 1/32 s. Only the display
    // transform reads EV compensation. No new path is traced here.
    const { width, height } = still
    const haze = mist ? hazeAt(still.view === 0 ? 0 : 1) : undefined
    const grade = warm && still.view !== 0
    const original = raw && !!still.raw
    const layers = original ? { ...still, radiance: still.raw! } : still
    const rgb = grade
      ? printLook(layers, 2 ** ev / 128, amberPrint, haze)
      : ev === 0 && !haze && !original
        ? still.rgb
        : displayFilm(layers, 2 ** ev / 128, { haze })
    const context = canvas.getContext('2d')!
    const image = context.createImageData(width, height)
    for (let i = 0; i < width * height; i++) {
      image.data[4 * i] = rgb[3 * i]
      image.data[4 * i + 1] = rgb[3 * i + 1]
      image.data[4 * i + 2] = rgb[3 * i + 2]
      image.data[4 * i + 3] = 255
    }
    canvas.width = width
    canvas.height = height
    context.putImageData(image, 0, 0)
    Object.assign(canvas.dataset, {
      rendered: still.viewKey,
      api: still.api,
      ev,
      mist,
      warm: grade,
      spp: still.spp,
      raw: original,
      resident: false,
      history: still.history ?? 0,
      paths: still.paths ?? 0,
      film: still.key ?? '',
    })
  }, [still, ev, path, mist, warm, raw])
  useEffect(() => {
    if (!traced) return
    const thread = new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' })
    worker.current = thread
    return () => {
      worker.current = null
      thread.postMessage({ close: true })
      const timeout = window.setTimeout(() => thread.terminate(), 2000)
      thread.onmessage = ({ data }) => {
        if (data.closed) {
          window.clearTimeout(timeout)
          thread.terminate()
        }
      }
    }
  }, [traced, run])
  useEffect(() => {
    if (!traced || !worker.current) return
    const thread = worker.current
    const id = ++request.current
    const live = mode === 'live'
    fail('')
    if (!live || !playing) report('GPU 준비 중')
    const reject = (message: string) => {
      if (id !== request.current) return
      play(false)
      fail(message)
      report('중단')
    }
    const deadline = window.setTimeout(() => {
      thread.terminate()
      reject('GPU 작업이 90초를 초과했습니다. 재시도로 장치를 다시 엽니다.')
    }, 90000)
    thread.onerror = (e) => {
      window.clearTimeout(deadline)
      reject(e.message)
    }
    thread.onmessage = ({ data }) => {
      if (data.id !== id || id !== request.current) {
        data.bitmap?.close()
        return
      }
      if (data.progress !== undefined) {
        report(data.api + ' · ' + data.progress + '%')
        return
      }
      window.clearTimeout(deadline)
      if (data.error) return reject(data.error)
      if (data.bitmap) {
        const canvas = cpu.current!
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width
          canvas.height = height
        }
        canvas.getContext('2d')!.drawImage(data.bitmap, 0, 0)
        data.bitmap.close()
        Object.assign(canvas.dataset, {
          rendered: data.viewKey,
          api: data.api,
          ev,
          mist,
          warm: warm && view !== 0,
          spp: data.spp,
          raw,
          history: data.history,
          paths: data.paths,
          film: data.key,
          resident: true,
          stabilize: !!features.stabilize,
          bytes: data.stats?.bytes ?? 0,
          readback: data.stats?.readbackBytes ?? 0,
          counters: JSON.stringify(data.stats?.counters ?? []),
          elapsed: data.elapsed,
        })
        show({ ...data, view, edit, mode, run })
        report(data.api + ' · 1 SPP')
        return
      }
      show({
        ...data,
        view,
        edit,
        mode,
        run,
        radiance: Float64Array.from(data.radiance),
        raw: Float64Array.from(data.raw),
        emission: Float64Array.from(data.emission),
        depth: Float64Array.from(data.depth),
      })
      report(data.api + ' · ' + data.spp + ' SPP')
    }
    thread.postMessage({
      id,
      api: forced,
      shot: view === 0 ? 0 : 1,
      live,
      spp: target,
      features,
      counters: params.get('counters') === '1',
      look: {
        exposure: 2 ** ev / 128,
        raw,
        print: warm && view !== 0 ? amberPrint : undefined,
        haze: mist ? hazeAt(view === 0 ? 0 : 1) : undefined,
      },
      settings: { size: [width, height], detail: view === 2, ...edit },
    })
    return () => {
      ++request.current
      window.clearTimeout(deadline)
      if (worker.current === thread) thread.postMessage({ cancel: true })
    }
  }, [
    mode,
    traced,
    view,
    width,
    height,
    edit,
    target,
    run,
    features,
    mode === 'live' ? ev : null,
    mode === 'live' ? warm : null,
    mode === 'live' ? mist : null,
    mode === 'live' ? raw : null,
  ])
  useEffect(() => {
    if (
      !playing ||
      mode !== 'live' ||
      still?.mode !== 'live' ||
      still.edit !== edit ||
      still.view !== view ||
      error
    )
      return
    // Advance only when the previous observation has actually been published.
    const tick = requestAnimationFrame(() =>
      setEdit({ ...edit, time: undefined, frame: ((edit.frame ?? Math.floor(time * 24)) + 1) % 288 }),
    )
    return () => cancelAnimationFrame(tick)
  }, [playing, mode, edit, still, view, time, error])
  useEffect(() => {
    if (!frame) return
    let disposed = false
    let close = () => {}
    fail('')
    report('준비 중')
    const reject = (e: unknown) => {
      if (!disposed) {
        fail(String(e))
        report('중단')
      }
    }
    if (path) {
      const thread = new Worker(new URL('./print.worker.ts', import.meta.url), { type: 'module' })
      thread.onerror = (e) => reject(e.message)
      thread.onmessage = ({ data }) => {
        if (disposed) return
        if (data.error) return reject(data.error)
        if (!data.rgb) {
          report('CPU · ' + Math.floor((100 * data.paths) / (width * height * spp)) + '%')
          return
        }
        if (data.viewKey !== frame.viewKey || data.sourceKey !== frame.sourceKey)
          return reject('다른 관측의 결과입니다.')
        show({ ...data, width, height, view, api: 'cpu', spp })
        report('CPU · ' + spp + ' SPP')
        thread.terminate()
      }
      thread.postMessage({ source: captureFrame(frame), spp })
      close = () => thread.terminate()
    } else {
      const canvas = gpu.current!
      async function draw() {
        scanWebAPI(forced)
        const preview = await output(frame!, realtime())
        if (disposed) return
        const device = await (forced === 'webgl2'
          ? createWebGL2Device({ canvas })
          : createWebGPUDevice({ canvas }).catch((e) => {
              if (forced === 'webgpu') throw e
              return createWebGL2Device({ canvas })
            }))
        if (disposed) {
          device.dispose()
          return
        }
        const renderer = createRenderer({ device })
        close = () => {
          renderer.dispose()
          device.dispose()
        }
        const live = await renderer.view({ ...preview.scene, id: 'scan.print' })
        if (disposed) return
        live.render({ time: preview.time, delta: 0, cut: true })
        await device.idle()
        if (disposed) return
        Object.assign(canvas.dataset, { rendered: frame!.viewKey, api: device.capabilities.backend })
        report(device.capabilities.backend)
      }
      void draw().catch(reject)
    }
    return () => {
      disposed = true
      close()
    }
  }, [path, frame, width, height, spp, run, view])
  const change = (delta: ScanOptions) => {
    play(false)
    setEdit({ ...edit, ...delta })
  }
  const togglePlayback = () => {
    if (playing && still?.mode === 'live' && still.view === view && still.edit) {
      ++request.current
      setEdit(still.edit)
    }
    play(!playing)
  }
  const choose = (value: Mode) => {
    play(false)
    setMode(value)
  }
  return (
    <div
      className="spatial-scan print-view"
      data-source={frame?.sourceKey ?? still?.sourceKey}
      data-view={frame?.viewKey ?? still?.viewKey}
    >
      <canvas
        key={(frame?.viewKey ?? 'gpu') + String(path) + run}
        ref={gpu}
        width={width}
        height={height}
        hidden={path}
        aria-label="실시간 촬영"
      />
      <canvas ref={cpu} hidden={!path} aria-label={traced ? 'GPU 경로 추적' : 'CPU 촬영'} />
      <div className="scan-tools">
        <section>
          <strong>
            {['거대 구조물', '검은 사막', '외장판 근접'][view]} · <output>{status}</output>
          </strong>
          <small>
            {view === 0 ? 'structure.ts · steel' : 'desert.ts · obsidian'}　/　{width} × {height}
          </small>
          {error && <span role="alert">{error}</span>}
          <label>
            출력 방식
            <select value={mode} onChange={(e) => choose(e.target.value as Mode)}>
              <option value="raster">래스터</option>
              <option value="live">GPU 실시간 · 1 SPP</option>
              <option value="gpu">GPU 오프라인</option>
              <option value="cpu">CPU 기준</option>
            </select>
          </label>
          {mode === 'gpu' && (
            <label>
              표본 예산
              <select value={target} onChange={(e) => setTarget(+e.target.value)}>
                <option value="16">검토 · 16 SPP</option>
                <option value="256">제작 · 256 SPP</option>
              </select>
            </label>
          )}
          {traced && (
            <div>
              {mode === 'live' && (
                <button onClick={togglePlayback}>{playing ? '일시정지' : '재생'}</button>
              )}
              <button aria-pressed={raw} onClick={() => setRaw(true)}>
                원본
              </button>
              <button aria-pressed={!raw} onClick={() => setRaw(false)}>
                복원
              </button>
            </div>
          )}
          {mode === 'live' && (
            <details>
              <summary>경로 추적 옵션</summary>
              {(
                [
                  ['hybrid', '래스터 첫 표면'],
                  ['direct', '직접광 재사용'],
                  ['indirect', '간접광 재사용'],
                  ['stabilize', '1:1 윤곽 안정화'],
                ] as const
              ).map(([field, label]) => (
                <label key={field}>
                  <input
                    type="checkbox"
                    disabled={forced === 'webgl2' && field !== 'stabilize'}
                    checked={!!features[field]}
                    onChange={(e) => setFeatures({ ...features, [field]: e.target.checked })}
                  />
                  {label}
                </label>
              ))}
            </details>
          )}
          {traced && still?.mode === mode && (
            <small>
              {mode === 'live'
                ? '연속 관측 ' + still.history + ' / 8 · GPU 제출'
                : '추가 경로 ' + still.paths?.toLocaleString()}
              {' · '}
              {Math.round(still.elapsed ?? 0)} ms
            </small>
          )}
          <label>
            시각{' '}
            <input
              type="range"
              min={0}
              max={11.99}
              step={0.01}
              value={time}
              onChange={(e) => change({ time: +e.target.value, frame: undefined })}
            />
            {time.toFixed(2)} s
          </label>
          <button
            onClick={() =>
              view === 0
                ? change({ weight: edit.weight === 1 ? 0.66 : 1 })
                : change({ radius: edit.radius === 80 ? 64 : 80 })
            }
          >
            {view === 0 ? '세로 가중치 ' + (edit.weight ?? 0.66) : '반경 ' + (edit.radius ?? 64) + ' m'}
          </button>
          <div>
            <button
              aria-pressed={edit.gain === 0}
              onClick={() => change({ gain: edit.gain === 0 ? 1 : 0 })}
            >
              스캔 끄기
            </button>
            <button
              aria-pressed={edit.dust === 0.6}
              onClick={() => change({ dust: edit.dust === 0.6 ? 0.18 : 0.6 })}
            >
              먼지
            </button>
            <button
              aria-pressed={edit.depthM === 0}
              onClick={() => change({ depthM: edit.depthM === 0 ? 0.004 : 0 })}
            >
              마모 깊이 0
            </button>
            <button
              aria-pressed={edit.sunSide === -1}
              onClick={() => change({ sunSide: edit.sunSide === -1 ? 1 : -1 })}
            >
              해 반전
            </button>
            {view !== 0 && (
              <button
                aria-pressed={edit.seam === 0}
                onClick={() => change({ seam: edit.seam === 0 ? 6500 : 0 })}
              >
                틈 끄기
              </button>
            )}
          </div>
          {!traced && (
            <label>
              경로 수
              <select value={spp} onChange={(e) => samples(+e.target.value)}>
                {[...new Set([1, 4, 16, 64, 256, initialSPP])].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          {!traced && (
            <button aria-pressed={path} onClick={() => choose(path ? 'raster' : 'cpu')}>
              {path ? '실시간으로 복귀' : 'CPU 패스 트레이싱'} (F)
            </button>
          )}
          {path && (
            <label>
              표시 노출{' '}
              <input
                type="range"
                min={-6}
                max={2}
                step={0.5}
                value={ev}
                onChange={(e) => expose(+e.target.value)}
              />
              {ev} EV
            </label>
          )}
          {path && (
            <div>
              <button aria-pressed={mist} onClick={() => setMist(!mist)}>
                안개
              </button>
              {view !== 0 && (
                <button aria-pressed={warm} onClick={() => setWarm(!warm)}>
                  따뜻한 발광
                </button>
              )}
            </div>
          )}
          <div>
            <button onClick={restore}>원복 (R)</button>
            <button onClick={() => retry(run + 1)}>재시도</button>
            <button onClick={onClose}>재생 화면</button>
          </div>
        </section>
        <nav>
          {(['구조물', '사막', '근접'] as const).map((v, i) => (
            <button
              key={v}
              aria-pressed={view === i}
              onClick={() => {
                select(i as View)
                restore()
              }}
            >
              {v}
            </button>
          ))}
        </nav>
      </div>
    </div>
  )
}
