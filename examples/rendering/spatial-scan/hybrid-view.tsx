import { useEffect, useRef, useState, type MouseEvent } from 'react'
import * as observations from './hybrid-observations'
import * as renderer from './hybrid-renderer'
import * as native from './native'

type Controls = { policy: renderer.Policy; edit: boolean; playing: boolean; index?: number }
type Preferences = Pick<Controls, 'policy' | 'playing'>
type Props = {
  editor?: boolean
  initialShot?: 0 | 1
  onLive: (shot: 0 | 1) => void
  onClose: (shot: 0 | 1) => void
}
const query = new URLSearchParams(location.search)
const layers = query.get('layers') === '1'
const measure = layers || query.get('measure') === '1'
const initial =
  query.get('observation') ??
  (query.get('view') === '2' ? (query.get('detail') === '1' ? 'detail' : 'basin-fhd') : 'tower-fhd')
const requested = query.get('renderer')
const selectedPolicy = requested === 'direct' || requested === 'virtual' ? requested : 'hybrid'
const description = (v: observations.Observation) =>
  [v.shot === 0 ? '거대 구조물' : v.detail ? '부유체 근접' : '검은 사막', v.size.join(' × ')].join(' · ')

export default function HybridView(props: Props) {
  const [id, select] = useState(() =>
    props.initialShot === undefined || observations.view(initial).shot === props.initialShot
      ? initial
      : props.initialShot === 0
        ? 'tower-fhd'
        : query.get('detail') === '1'
          ? 'detail'
          : 'basin-fhd',
  )
  const [api, setApi] = useState<'webgpu' | 'webgl2'>(
    () => native.scanWebAPI(query.get('api')) ?? ('gpu' in navigator ? 'webgpu' : 'webgl2'),
  )
  const [preferences, remember] = useState<Preferences>({
    policy: selectedPolicy,
    playing: !measure && query.get('play') === '1',
  })
  useEffect(() => {
    if (measure || !query.has('play')) return
    const url = new URL(location.href)
    url.searchParams.set('view', String(observations.view(id).shot + 1))
    url.searchParams.set('observation', id)
    url.searchParams.set('api', api)
    url.searchParams.set('renderer', preferences.policy)
    url.searchParams.set('play', preferences.playing ? '1' : '0')
    history.replaceState(history.state, '', url)
  }, [id, api, preferences])
  return (
    <Observation
      key={id + api}
      {...props}
      view={observations.view(id)}
      api={api}
      select={select}
      changeApi={setApi}
      preferences={preferences}
      remember={remember}
    />
  )
}
type Options = Props & {
  view: observations.Observation
  api: 'webgpu' | 'webgl2'
  select: (id: string) => void
  changeApi: (api: 'webgpu' | 'webgl2') => void
  preferences: Preferences
  remember: (preferences: Preferences) => void
}

function Observation({
  onLive,
  onClose,
  editor,
  view,
  api,
  select,
  changeApi,
  preferences,
  remember,
}: Options) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const opened = useRef<Awaited<ReturnType<typeof renderer.open>> | undefined>(undefined)
  const state = useRef<Controls>({
    ...preferences,
    edit: false,
    index: preferences.playing ? 0 : undefined,
  })
  const [controls, setControls] = useState(state.current)
  const [status, setStatus] = useState<'starting' | 'ready' | 'unsupported' | 'error'>('starting')
  const [message, show] = useState('장면을 여는 중…')
  const [pixel, inspect] = useState('')
  const [stats, log] = useState('')
  const [width, height] = view.size
  function change(update: Partial<Controls>) {
    const next = { ...state.current, ...update }
    state.current = next
    setControls(next)
    if (next.policy !== preferences.policy || next.playing !== preferences.playing)
      remember({ policy: next.policy, playing: next.playing })
    inspect('')
  }
  async function pick(e: MouseEvent<HTMLCanvasElement>) {
    const session = opened.current
    if (!session || measure) return
    const rect = e.currentTarget.getBoundingClientRect()
    const scale = Math.min(rect.width / width, rect.height / height)
    const x = Math.floor((e.clientX - rect.left - rect.width / 2) / scale + width / 2)
    const y = Math.floor((e.clientY - rect.top - rect.height / 2) / scale + height / 2)
    if (x < 0 || x >= width || y < 0 || y >= height) return
    if (state.current.playing) change({ playing: false })
    try {
      inspect('선택한 픽셀의 조명 기여를 읽는 중…')
      const data = await session.inspect(x, y)
      if (opened.current === session) inspect(JSON.stringify({ x, y, data }, null, 2))
    } catch (error) {
      if (opened.current === session) inspect(String(error))
    }
  }
  useEffect(() => {
    const surface = canvas.current!
    const stop = new AbortController()
    const { signal } = stop
    const startedAtMs = performance.now()
    let raf = 0
    let failed = false
    function fail(error: unknown) {
      if (signal.aborted || failed) return
      failed = true
      cancelAnimationFrame(raf)
      setStatus('error')
      show(String(error))
    }
    async function start() {
      const session = await renderer.open(surface, api)
      if (signal.aborted) {
        session.dispose()
        return
      }
      opened.current = session
      if (layers) {
        // Readbacks are isolated from the throughput runs. Do not count time spent compiling
        // or reading the diagnostic render targets as a physical presentation timestamp.
        const frame = observations.playback(view)('cold')
        let begin: number | undefined
        const pending: Promise<void>[] = []
        let count = 0
        let completedMs = 0
        let stats
        do {
          if (pending.length === 2) await pending.shift()
          signal.throwIfAborted()
          const sent = await session.draw(frame, selectedPolicy)
          stats = sent.stats
          Object.assign(window, { __lightingFrame: stats })
          const preparing = 'preparing' in stats && stats.preparing === true
          const ready = stats.policy === selectedPolicy && !preparing && !stats.unsupported
          if (ready) begin ??= performance.now()
          const submitted = begin
          pending.push(
            sent.done
              .then(() => {
                if (submitted !== undefined) completedMs = performance.now() - submitted
              })
              .catch(fail),
          )
          if (
            !ready &&
            (stats.unsupported ||
              begin !== undefined ||
              stats.policy !== 'direct' ||
              selectedPolicy === 'direct' ||
              (!preparing && pending.length > 1))
          )
            throw new Error(stats.unsupported ?? 'Lighting policy unavailable during capture')
          if (ready) count++
          if (failed) return
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        } while (begin === undefined || performance.now() - begin < 2000)
        await Promise.all(pending)
        if (signal.aborted || failed) return
        const elapsedMs = performance.now() - begin
        const raw = await session.layers()
        const support = await session.confidence()
        if (support.width !== width || support.height !== height)
          throw new Error('Confidence grid mismatch')
        if (signal.aborted) return
        Object.assign(window, {
          __lightingLayers: {
            frame,
            raw: {
              ...raw,
              confidence: support.confidence,
              surface: support.surface,
              row: support.row,
              weight: support.weight,
            },
            count,
            startupMs: begin - startedAtMs,
            elapsedMs,
            completedMs,
            stats,
          },
        })
        surface.dataset.policy = stats.policy
        surface.dataset.rendered = frame.viewKey
        setStatus('ready')
        show('선형 기여 회수 완료')
        return
      }
      if (measure) {
        surface.dataset.policy = selectedPolicy
        await observations.runObservation({
          canvas: surface,
          api,
          signal,
          startedAtMs,
          draw: async (frame) => {
            const sent = await session.draw(frame, selectedPolicy)
            surface.dataset.policy = sent.stats.policy
            return sent
          },
        })
        if (!signal.aborted) {
          setStatus('ready')
          show('측정 완료')
        }
        return
      }
      const play = observations.playback(view)
      const pending: Promise<void>[] = []
      let last: Controls | undefined
      let frame: ReturnType<typeof play> | undefined
      let refreshed = 0
      let completions = 0
      let started = performance.now()
      async function draw() {
        if (pending.length === 2) await pending.shift()
        if (signal.aborted || failed) return
        const next = state.current
        if (!frame || next.index !== last?.index || next.edit !== last?.edit) {
          frame = play(next.edit ? 'edit' : 'cold', next.index)
        }
        last = next
        const { viewKey, sourceKey } = frame
        const sent = await session.draw(frame, next.policy)
        const end = sent.done
          .then(() => {
            if (signal.aborted || failed) return
            completions++
            const now = performance.now()
            surface.dataset.firstPolicy ??= sent.stats.policy
            surface.dataset.firstFrame ??= viewKey
            if (!next.playing && next !== state.current) return
            surface.dataset.policy = sent.stats.policy
            surface.dataset.rendered = viewKey
            surface.dataset.source = sourceKey
            Object.assign(window, { __lightingFrame: sent.stats })
            const unsupported = next.policy !== 'direct' && sent.stats.unsupported
            setStatus(unsupported ? 'unsupported' : 'ready')
            if (unsupported) {
              show(
                (next.policy === 'virtual' ? '가상화 GI' : '하이브리드') +
                  ' 사용 불가 · 직접광으로 표시 중 · ' +
                  unsupported,
              )
              return
            }
            if (!refreshed || now - refreshed >= 250) {
              const rate = refreshed ? Math.round((completions * 1000) / (now - started)) : undefined
              show(
                (rate === undefined ? '첫 화면 완료' : rate + ' GPU 완료/초') +
                  (sent.stats.preparing
                    ? next.policy === 'virtual'
                      ? ' · 직접광 표시 중, 가상화 GI 준비 중'
                      : ' · 직접광 표시 중, 하이브리드 준비 중'
                    : sent.stats.pendingSelection
                      ? ' · 표면 대응표 준비 중'
                      : '') +
                  ' · ' +
                  (next.index === undefined ? '7.680' : (next.index / observations.hz).toFixed(3)) +
                  ' s',
              )
              log(JSON.stringify(sent.stats, null, 2))
              setControls(state.current)
              refreshed = started = now
              completions = 0
            }
          })
          .catch(fail)
        pending.push(end)
        if (next.playing && next === state.current)
          state.current = { ...next, index: ((next.index ?? -1) + 1) % observations.frameCount }
        if (!signal.aborted && !failed) raf = requestAnimationFrame(() => void draw().catch(fail))
      }
      await draw()
    }
    void start().catch(fail)
    return () => {
      stop.abort()
      cancelAnimationFrame(raf)
      if (layers) Reflect.deleteProperty(window, '__lightingLayers')
      Reflect.deleteProperty(window, '__lightingFrame')
      opened.current?.dispose()
      opened.current = undefined
    }
  }, [view, api])
  return (
    <div className="spatial-scan print-view" data-hybrid-view="">
      <canvas
        data-lighting=""
        data-api={api}
        aria-label="조명 비교"
        onClick={pick}
        ref={canvas}
        width={width}
        height={height}
        style={{ cursor: 'crosshair' }}
      />
      <div className="scan-tools">
        <section>
          <strong>{description(view)}</strong>
          <output role={status === 'error' ? 'alert' : undefined} data-status={status}>
            {message}
          </output>
          <label>
            관측
            <select
              aria-label="관측"
              value={view.id}
              onChange={(e) => select(e.target.value)}
              disabled={measure}
            >
              {observations.views.map((v) => (
                <option key={v.id} value={v.id}>
                  {description(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            장치
            <select
              aria-label="장치"
              value={api}
              onChange={(e) => changeApi(e.target.value === 'webgpu' ? 'webgpu' : 'webgl2')}
              disabled={measure}
            >
              <option value="webgpu">WebGPU</option>
              <option value="webgl2">WebGL 2</option>
            </select>
          </label>
          {!measure && (
            <>
              <div>
                <button
                  data-action="direct"
                  aria-pressed={controls.policy === 'direct'}
                  onClick={() => change({ policy: 'direct' })}
                >
                  A · 직접광
                </button>
                <button
                  data-action="hybrid"
                  aria-pressed={controls.policy === 'hybrid'}
                  onClick={() => change({ policy: 'hybrid' })}
                >
                  B · 하이브리드
                </button>
                <button
                  data-action="virtual"
                  aria-pressed={controls.policy === 'virtual'}
                  onClick={() => change({ policy: 'virtual' })}
                >
                  V · 가상화 GI
                </button>
              </div>
              <label>
                60 Hz
                <input
                  aria-label="관측 프레임"
                  type="range"
                  min="0"
                  max={observations.frameCount - 1}
                  step="1"
                  value={controls.index ?? 461}
                  onChange={(e) => change({ playing: false, index: e.target.valueAsNumber })}
                />
              </label>
              <div>
                <button
                  data-action="play"
                  onClick={() => change({ playing: !controls.playing, index: state.current.index ?? 0 })}
                >
                  {controls.playing ? '정지' : '재생'}
                </button>
                <button
                  data-action="move"
                  onClick={() =>
                    change({
                      playing: false,
                      index: ((state.current.index ?? 0) + 120) % observations.frameCount,
                    })
                  }
                >
                  이동
                </button>
                <button data-action="still" onClick={() => change({ playing: false, index: undefined })}>
                  7.68초
                </button>
              </div>
              <div>
                <button
                  data-action="edit"
                  aria-pressed={controls.edit}
                  onClick={() => change({ edit: true, playing: false })}
                >
                  {view.field === 'gain' ? '스캔 끄기' : view.field === 'seam' ? '틈 끄기' : '해 반전'}
                </button>
                <button data-action="undo" onClick={() => change({ edit: false, playing: false })}>
                  원복
                </button>
                <small>
                  {view.field} = {view.values[controls.edit ? 2 : 0]}
                </small>
              </div>
              <small>화면을 클릭하면 해당 픽셀의 조명 정보를 확인합니다.</small>
              {pixel && (
                <small
                  data-pixel=""
                  style={{
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    maxHeight: '25vh',
                    overflowY: 'auto',
                  }}
                >
                  {pixel}
                </small>
              )}
              <details>
                <summary>프레임 진단</summary>
                <small style={{ whiteSpace: 'pre-wrap' }}>{stats}</small>
              </details>
            </>
          )}
          <div>
            <button data-action="live" onClick={() => onLive(view.shot)}>
              실시간 화면
            </button>
            <button data-action="close" onClick={() => onClose(view.shot)}>
              촬영 화면
            </button>
            {editor && !measure && <a href="./?project=open">목록</a>}
          </div>
        </section>
      </div>
    </div>
  )
}
