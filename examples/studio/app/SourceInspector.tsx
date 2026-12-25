import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Blocks,
  Braces,
  CheckCircle2,
  CircleAlert,
  CornerDownRight,
  FileCode2,
  FileUp,
  LocateFixed,
  Play,
  StepForward,
  Square,
  X,
} from 'lucide-react'
import { diagnosticPage } from '../../../packages/engine/src/diagnostic-page'
import { draft, limit, saveDraft, selectionOffsets } from './declaration-file'
import { fieldInspector, surfaceInspector, unitLabel } from '../../../packages/engine/src/inspection'
import { ReadoutPanel } from './ReadoutPanel'
import type { Diagnostic, SourceSpan } from '../../../packages/engine/src/authoring'
import type { World } from '../../../packages/engine/src/world'
import type { Quantity } from '../../../packages/engine/src/units'
import { review } from './review-task'
import { TrackPlot } from './TrackPlot'
import { JointPlot, type JointSelection } from './JointPlot'
import { BlendPlot } from './BlendPlot'
import { ControllerPlot } from './ControllerPlot'
import { AudioPlot } from './AudioPlot'
import { MusicPlot } from './MusicPlot'
import { VfxPlot } from './VfxPlot'
import type { Review } from '../../../works/review'
import type { DeclarationText as Draft } from '../../../packages/engine/src/review'
import './source-inspector.css'

const defaultTools = { field: fieldInspector(), surface: surfaceInspector() }
const labels = {
  game: '게임',
  features: '기능 합성',
  world: '월드',
  scenario: '시나리오',
  domain: '도메인',
  network: '네트워크',
  snapshot: '실행 스냅샷',
  save: '게임 저장 파일',
  room: '서버 저장 파일',
  trials: '반복 실험',
  measure: '단위 계산',
  scalarField: '공간 필드',
  surface: '지면',
  vfx: '입자 효과',
  vfxSequence: '방출 기록',
  controller: '이동 경로',
  audioGraph: '오디오 경로',
  music: '음악 구성',
  soundtrack: '음악 재생 기록',
  track: '키프레임 트랙',
  clip: '애니메이션 클립',
  blendTree: '블렌드 트리',
  skeleton: '관절 계층',
  rig: '관절 애니메이션',
  playhead: '재생 시계',
  signals: '신호 연결',
  meter: '음량계',
  verticalBody: '수직 운동',
  streaming: '구역 선언',
}
const matches = { generated: '생성한 호출', ancestor: '상위 선언', syntax: '문법', exact: '원문' }
const leading = 22
type Tab = 'main' | 'plugins'
const isSelection = (item: File) => /\.plugins\.(json|ya?ml)$/i.test(item.name)
type State = 'idle' | 'busy' | 'stopped' | Review | { message: string }
function status(state: State, { total, causes }: ReturnType<typeof diagnosticPage<Diagnostic>>) {
  if (state === 'idle') return '검사 대기'
  if (state === 'busy') return '검사 중'
  if (state === 'stopped') return '검사 중지됨'
  if ('message' in state) return '검사 중단'
  if (state.ok) return '검사 통과'
  return '문제 ' + (total - causes) + '건' + (causes ? ' · 원인 ' + causes + '건' : '')
}
function pathOf(path: Diagnostic['source']) {
  if (!path.length) return '문서 전체'
  return path.map((key, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {typeof key === 'number' ? '[' + key + ']' : (i ? '.' : '') + key}
    </Fragment>
  ))
}

const accessLabels = { read: '읽기', write: '쓰기', relation: '관계 연결' }
function ReferenceGroup({ site }: { site: NonNullable<Diagnostic['reference']> }) {
  return (
    <span className="reference-group" data-reference-access={site.access}>
      <span>
        {accessLabels[site.access]} · 개체 {site.affected}개
      </span>
      {site.examples.map(({ reason, subject, entity, count }) => (
        <span key={reason} data-reference-reason={reason}>
          <span>{reason === 'readOnly' ? '읽기 전용' : '대상 없음'}</span>
          <strong>{subject}</strong>
          <span>
            {entity}
            {count > 1 ? ' 외 ' + (count - 1) + '개' : ''}
          </span>
        </span>
      ))}
    </span>
  )
}

export default function SourceInspector({ world, close }: { world: World; close: () => void }) {
  const panel = useRef<HTMLDialogElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const tools = useRef(new Map<string, Draft>())
  const file = useRef<HTMLInputElement>(null)
  const pluginFile = useRef<HTMLInputElement>(null)
  const focus = useRef<SourceSpan | null>(null)
  const highlight = useRef<{ start: number; end: number; position: SourceSpan['start'] } | null>(null)
  const clock = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const revision = useRef(0)
  const [tab, show] = useState<Tab>('main')
  const [plugins, choose] = useState<Draft>()
  const [main, edit] = useState<Draft>(() => ({
    name: world.name + '.json',
    text: JSON.stringify(world, null, 2),
    format: 'json',
  }))
  const doc = tab === 'plugins' && plugins ? plugins : main
  const [state, set] = useState<State>('idle')
  const [selected, select] = useState<number>()
  const [scroll, move] = useState(0)
  const [through, seek] = useState('')
  const [executionOrder, orderLayers] = useState(false)
  const [jointView, poseAt] = useState<JointSelection>({})
  const levels = useRef<Readonly<Record<string, number>> | undefined>(undefined)
  const count = useMemo(() => 1 + (doc.text.match(/\r\n?|\n/g)?.length ?? 0), [doc.text])
  const first = Math.floor(scroll / leading)
  const busy = state === 'busy'
  const result = typeof state === 'object' && 'ok' in state ? state : undefined
  const readings = result?.ok ? (result.signals?.values ?? result.part?.values) : undefined
  const spatial = result?.ok ? (result.surface ?? result.field) : undefined
  const nextMarker = result?.ok ? result.playhead?.state?.nextMarker : undefined
  const recent = result?.ok ? result.playhead?.state?.recent : undefined
  const diagnostics = useMemo(
    () => diagnosticPage(result && !result.ok ? result.locations : []),
    [result],
  )
  useEffect(() => {
    const dialog = panel.current!
    dialog.showModal()
    const input = editor.current!
    const resize = new ResizeObserver(() => {
      const selection = highlight.current
      if (
        !selection ||
        input.selectionStart !== selection.start ||
        input.selectionEnd !== selection.end ||
        document.activeElement !== input
      )
        return
      scrollToSource(input, selection.position)
    })
    resize.observe(input)
    return () => {
      resize.disconnect()
      revision.current++
      active.current?.abort()
      dialog.close()
    }
  }, [])
  useLayoutEffect(() => {
    if (!focus.current) return
    reveal(focus.current)
    focus.current = null
  }, [tab])
  function reset(next: State = 'idle') {
    focus.current = null
    highlight.current = null
    revision.current++
    active.current?.abort()
    active.current = null
    select(undefined)
    set(next)
  }
  function change(next: Draft) {
    reset()
    poseAt({})
    levels.current = undefined
    if (tab === 'plugins') choose(next)
    else edit(next)
  }
  function view(next: Tab) {
    if (tab === next) return
    highlight.current = null
    select(undefined)
    show(next)
    move(0)
  }
  async function open(input?: File, selection?: File) {
    if (!input && !selection) return
    reset()
    const request = revision.current
    try {
      const [declaration, choice] = await Promise.all([
        input && draft(input),
        selection && draft(selection),
      ])
      if (request !== revision.current) return
      if (declaration) {
        edit(declaration)
        poseAt({})
        levels.current = undefined
      }
      if (choice) choose(choice)
      show(declaration ? 'main' : 'plugins')
      if (editor.current) {
        editor.current.scrollTop = 0
        editor.current.scrollLeft = 0
      }
      move(0)
    } catch (error) {
      if (request === revision.current) set({ message: (error as Error).message })
    }
  }
  async function run(
    atTick?: number,
    driver: Quantity | undefined = jointView.driver,
    controls = levels.current,
  ) {
    if (!main.text.trim() || !clock.current?.reportValidity()) return
    const target = atTick === undefined ? through : String(atTick / 1e6)
    if (atTick !== undefined) seek(target)
    reset('busy')
    if ([main, plugins].some((entry) => entry && new Blob([entry.text]).size > limit))
      return set({ message: '원문 크기는 4 MiB 이하여야 합니다.' })
    const current = (active.current = new AbortController())
    const checked = await review(
      { ...main, plugins, driver, controls, through: target === '' ? undefined : Number(target) },
      current.signal,
    )
    if (active.current !== current || current.signal.aborted) return
    active.current = null
    if (checked.ok && checked.value.ok) {
      poseAt({ ...jointView, driver: checked.value.posture?.driver })
      levels.current = checked.value.audioGraph ? controls : undefined
    }
    set(
      checked.ok
        ? checked.value
        : {
            message:
              checked.error.code === 'task.timeout'
                ? '12초 안에 끝나지 않아 중지했습니다. 검사 시각을 앞당겨 보세요.'
                : checked.error.message || checked.error.code,
          },
    )
  }
  function go(item: SourceSpan, index?: number) {
    const target = result && !result.ok && result.document === 'plugins' ? 'plugins' : 'main'
    if (tab === target) reveal(item)
    else {
      focus.current = item
      show(target)
    }
    select(index)
  }
  function reveal(item: SourceSpan) {
    const input = editor.current!
    input.focus({ preventScroll: true })
    const { start, end } = selectionOffsets(doc.text, item)
    input.setSelectionRange(start, end)
    highlight.current = { start, end, position: item.start }
    scrollToSource(input, item.start)
  }
  function scrollToSource(input: HTMLTextAreaElement, position: SourceSpan['start']) {
    input.scrollTop = Math.max(0, (position.line - 1) * leading - input.clientHeight * 0.32)
    input.scrollLeft = Math.max(0, (position.column - 1) * 8 - input.clientWidth * 0.25)
    move(input.scrollTop)
  }
  const save = () => saveDraft(doc)
  return (
    <dialog
      ref={panel}
      className="source-inspector"
      aria-labelledby="source-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (!(e.ctrlKey || e.metaKey)) return
        if (e.key === 'Enter' || e.code === 'KeyS' || e.code === 'KeyO') {
          e.preventDefault()
          if (e.key === 'Enter') void run()
          else if (e.code === 'KeyS') save()
          else file.current?.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const files = Array.from(e.dataTransfer.files)
        const choices = files.filter(isSelection)
        const declarations = files.filter((item) => !isSelection(item))
        if (choices.length > 1 || declarations.length > 1)
          return reset({ message: '게임 선언 하나와 .plugins 선택 파일 하나를 함께 놓을 수 있습니다.' })
        void open(declarations[0], choices[0])
      }}
    >
      <div>
        <div className="source-top">
          <FileCode2 />
          <h2 id="source-title">선언 검사</h2>
          <span className="source-file" title={doc.name}>
            {doc.name}
          </span>
          <button onClick={() => file.current?.click()}>
            <FileUp />
            파일 열기
          </button>
          <input
            type="file"
            hidden
            ref={file}
            aria-label="검사할 선언 파일"
            accept=".json,.yaml,.yml"
            onChange={(e) => {
              void open(e.currentTarget.files?.[0])
              e.currentTarget.value = ''
            }}
          />
          <button
            className="source-add"
            onClick={() => pluginFile.current?.click()}
            title={plugins ? '플러그인 선택 파일 바꾸기' : '플러그인 선택 파일 열기'}
            aria-label={plugins ? '플러그인 바꾸기' : '플러그인 연결'}
          >
            <Blocks />
            <span>{plugins ? '플러그인 바꾸기' : '플러그인 연결'}</span>
          </button>
          <input
            type="file"
            hidden
            ref={pluginFile}
            aria-label="플러그인 선택 파일"
            accept=".json,.yaml,.yml"
            onChange={(e) => {
              void open(undefined, e.currentTarget.files?.[0])
              e.currentTarget.value = ''
            }}
          />
          <button onClick={save} disabled={!doc.text}>
            <ArrowDownToLine />
            사본 저장
          </button>
          <button className="icon" aria-label="검사 닫기" onClick={close}>
            <X />
          </button>
        </div>
        {plugins && (
          <div className="source-tabs" role="group" aria-label="연결된 원문">
            <button
              aria-label="게임 원문"
              aria-pressed={tab === 'main'}
              title={main.name}
              onClick={() => view('main')}
            >
              <FileCode2 />
              <span>{main.name}</span>
            </button>
            <button
              aria-label="플러그인 원문"
              aria-pressed={tab === 'plugins'}
              title={plugins.name}
              onClick={() => view('plugins')}
            >
              <Blocks />
              <span>{plugins.name}</span>
            </button>
            <button
              className="icon"
              aria-label="플러그인 연결 해제"
              title="플러그인 연결 해제"
              onClick={() => {
                reset()
                view('main')
                choose(undefined)
              }}
            >
              <X />
            </button>
          </div>
        )}
      </div>
      <div className="source-body">
        <div className="source-doc">
          <div className="source-controls">
            <Braces />
            <select
              aria-label="선언 형식"
              value={doc.format}
              onChange={(e) => change({ ...doc, format: e.target.value as Draft['format'] })}
            >
              <option value="json">JSON</option>
              <option value="yaml">YAML</option>
            </select>
            <span>{count.toLocaleString()}행</span>
            <div className="spacer" />
            <label>
              검사 시각{' '}
              <input
                ref={clock}
                type="number"
                min="0"
                max="172800"
                step="0.000001"
                placeholder="자동"
                value={through}
                aria-label="검사 시각 (초)"
                onChange={(e) => {
                  reset()
                  seek(e.target.value)
                }}
              />
              초
            </label>
            {/* A pointer held on Stop must not start a second worker if the first finishes. */}
            {busy ? (
              <button key="stop" className="source-run" onClick={() => reset('stopped')}>
                <Square />
                검사 중지
              </button>
            ) : (
              <button
                key="run"
                className="source-run"
                onClick={() => void run()}
                disabled={!main.text.trim()}
                title="Ctrl / ⌘ + Enter"
              >
                <Play />
                검사 실행
              </button>
            )}
          </div>
          <div className="source-code">
            <div aria-hidden className="line-numbers">
              <div style={{ transform: 'translateY(-' + (scroll % leading) + 'px)' }}>
                {Array.from({ length: Math.max(0, Math.min(100, count - first)) }, (_, i) => (
                  <div
                    key={first + i}
                    className={
                      result &&
                      !result.ok &&
                      selected !== undefined &&
                      result.locations[selected]?.start.line === first + i + 1
                        ? 'marked'
                        : ''
                    }
                  >
                    {first + i + 1}
                  </div>
                ))}
              </div>
            </div>
            <textarea
              key={tab}
              ref={editor}
              value={doc.text}
              onChange={(e) => change({ ...doc, text: e.target.value })}
              onScroll={(e) => move(e.currentTarget.scrollTop)}
              wrap="off"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="선언 원문"
            />
          </div>
        </div>
        <section className="source-report" aria-label="검사 결과">
          <div
            className={'report-head ' + (result?.ok ? 'passed' : result ? 'failed' : '')}
            role="status"
          >
            {result?.ok ? <CheckCircle2 /> : result ? <CircleAlert /> : <LocateFixed />}
            {status(state, diagnostics)}
          </div>
          {typeof state === 'object' && 'message' in state && <p>{state.message}</p>}
          {typeof state === 'string' && (
            <p>
              {busy
                ? '선언과 실행 결과를 확인하고 있습니다.'
                : 'JSON 또는 YAML 선언과 저장 파일을 검사합니다. 저장 파일은 저장된 시각부터 이어서 실행합니다. 오류를 선택하면 해당 원문으로 이동합니다.'}
            </p>
          )}
          {result?.ok && spatial && (
            <ReadoutPanel
              key={result.kind}
              label={labels[result.kind]}
              input={spatial}
              base={result.surface ? defaultTools.surface : defaultTools.field}
              tools={tools.current}
            />
          )}
          {result?.ok && !spatial && (
            <dl>
              <dt>선언</dt>
              <dd>{labels[result.kind]}</dd>
              {result.vfx && (
                <VfxPlot
                  vfx={result.vfx}
                  time={result.time}
                  executionOrder={executionOrder}
                  orderLayers={orderLayers}
                  go={go}
                  seek={(tick) => void run(tick)}
                />
              )}
              {result.controller && <ControllerPlot scene={result.controller} doc={main} go={go} />}
              {result.audioGraph && (
                <AudioPlot
                  graph={result.audioGraph}
                  go={go}
                  apply={(values) => void run(undefined, undefined, values)}
                />
              )}
              {result.music && (
                <MusicPlot music={result.music} go={go} seek={(tick) => void run(tick)} />
              )}
              {result.playhead?.state && (
                <>
                  <dt>시계</dt>
                  <dd>{result.playhead.id}</dd>
                  <dt>재생 상태</dt>
                  <dd>{result.playhead.state.playing ? '재생 중' : '멈춤'}</dd>
                  <dt>재생 위치</dt>
                  <dd>{result.playhead.state.position / 1e6}초</dd>
                  {result.playhead.markers && (
                    <>
                      <dt>마커</dt>
                      <dd>{result.playhead.markers}개</dd>
                      <dt>다음 위치</dt>
                      <dd>{nextMarker ? nextMarker.position / 1e6 + '초' : '예약 없음'}</dd>
                      {nextMarker && (
                        <>
                          <dt>예약 시각</dt>
                          <dd>
                            {nextMarker.tick <= 86400e6 ? (
                              <button
                                className="source-marker-seek"
                                aria-label={'예약 시각 ' + nextMarker.tick / 1e6 + '초 검사'}
                                title="예약된 게임 시각까지 다시 실행"
                                onClick={() => void run(nextMarker.tick)}
                              >
                                {nextMarker.tick / 1e6}초 <StepForward />
                              </button>
                            ) : (
                              nextMarker.tick / 1e6 + '초'
                            )}
                          </dd>
                        </>
                      )}
                    </>
                  )}
                </>
              )}
              {result.part && (
                <>
                  <dt>시계</dt>
                  <dd>{result.part.clock.id}</dd>
                  <dt>갱신 주기</dt>
                  <dd>
                    {result.part.clock.trigger.window}초에 {result.part.clock.trigger.count}회
                  </dd>
                  {result.part.analysis && (
                    <>
                      <dt>측정 방식</dt>
                      <dd>{result.part.analysis.kind === 'rms' ? 'RMS' : '피크'}</dd>
                    </>
                  )}
                </>
              )}
              {result.posture && (
                <>
                  <dt>좌표계</dt>
                  <dd>
                    {result.posture.pose.space.id} · {result.posture.pose.space.unit}
                  </dd>
                  <dt>관절</dt>
                  <dd>{result.posture.sources.length}개</dd>
                  {result.rig && (
                    <>
                      <dt>검사 시각</dt>
                      <dd>{result.time}초</dd>
                    </>
                  )}
                  <dt className="source-packages">{result.rig ? '동작 자세' : '기준 자세'}</dt>
                  <dd className="source-packages">
                    <JointPlot
                      joints={(result.rig ?? result.skeleton)!.joints}
                      posture={result.posture}
                      view={jointView}
                      change={poseAt}
                      unitLabel={unitLabel}
                      reveal={go}
                      apply={(driver) => void run(undefined, driver)}
                    />
                  </dd>
                </>
              )}
              {result.blendTree?.preview && (
                <>
                  <dt>기준점</dt>
                  <dd>{result.blendTree.stops.length}개</dd>
                  <dt>채널</dt>
                  <dd>{result.blendTree.preview.channels.length}개</dd>
                  <dt>검사 시각</dt>
                  <dd>{result.time}초</dd>
                  <dt className="source-packages">채널별 변화</dt>
                  <dd className="source-packages">
                    <BlendPlot preview={result.blendTree.preview} unitLabel={unitLabel} />
                  </dd>
                </>
              )}
              {result.clip && result.clip.pose && (
                <>
                  <dt>채널</dt>
                  <dd>{result.clip.channels.length}개</dd>
                  <dt>마지막 키</dt>
                  <dd>{result.clip.duration}초</dd>
                  <dt>검사 시각</dt>
                  <dd>{result.time}초</dd>
                  <dt className="source-packages">채널별 값</dt>
                  <dd className="source-packages">
                    {Object.entries(result.clip.pose).map(([id, { value, unit }]) => (
                      <span key={id} data-channel={id}>
                        {id} · {Number(value.toPrecision(12))} {unitLabel(unit)}
                      </span>
                    ))}
                  </dd>
                </>
              )}
              {result.track && result.track.preview && (
                <>
                  <dt>재생 방식</dt>
                  <dd>{{ once: '한 번', loop: '반복', pingPong: '왕복' }[result.track.mode]}</dd>
                  <dt>키프레임</dt>
                  <dd>{result.track.keys}개</dd>
                  <dt>검사 시각</dt>
                  <dd>{result.time}초</dd>
                  <dt>검사 결과</dt>
                  <dd>
                    {Number(result.track.preview.value.toPrecision(12))} {unitLabel(result.track.unit)}
                  </dd>
                  <dt className="source-packages">구간 탐색</dt>
                  <dd className="source-packages">
                    <TrackPlot
                      preview={result.track.preview}
                      min={result.track.bounds.min}
                      max={result.track.bounds.max}
                      unit={unitLabel(result.track.unit)}
                    />
                  </dd>
                </>
              )}
              {result.measure && (
                <>
                  <dt>계산 결과</dt>
                  <dd>
                    {result.measure.value} {unitLabel(result.measure.unit)}
                  </dd>
                </>
              )}
              {result.signals && (
                <>
                  <dt>연결 수</dt>
                  <dd>{result.signals.bindings}</dd>
                  <dt>갱신 주기 수</dt>
                  <dd>{result.signals.clocks}</dd>
                </>
              )}
              {result.save && (
                <>
                  <dt>게임</dt>
                  <dd>{result.save.id}</dd>
                  <dt>데이터 버전</dt>
                  <dd>{result.save.gameVersion}</dd>
                  <dt>슬롯</dt>
                  <dd>{result.save.slot}</dd>
                  <dt>저장 번호</dt>
                  <dd>{result.save.revision}</dd>
                </>
              )}
              {result.room && (
                <>
                  <dt>슬롯</dt>
                  <dd>{result.room.slot}</dd>
                  <dt>저장 번호</dt>
                  <dd>{result.room.revision}</dd>
                  <dt>기록된 상대</dt>
                  <dd>{result.room.peers}</dd>
                  <dt>처리 기록</dt>
                  <dd>{result.room.receipts}</dd>
                  <dt>미전달 출력</dt>
                  <dd>{result.room.pending}</dd>
                </>
              )}
              {result.trials && (
                <>
                  <dt>실행 수</dt>
                  <dd>{result.trials.runs}</dd>
                  <dt>관측 항목</dt>
                  <dd>{result.trials.signals}</dd>
                </>
              )}
              {result.streaming && (
                <>
                  <dt>전체 구역</dt>
                  <dd>{result.streaming.chunks}</dd>
                  <dt>실행한 구역</dt>
                  <dd>{result.streaming.inline}</dd>
                  <dt>외부 에셋 대기</dt>
                  <dd>{result.streaming.deferred.length}</dd>
                  {result.streaming.deferred.slice(0, 8).map(({ chunk, asset }) => (
                    <dd className="source-packages" key={chunk}>
                      {chunk} · {asset}
                    </dd>
                  ))}
                  {result.streaming.deferred.length > 8 && (
                    <dd className="source-packages">외 {result.streaming.deferred.length - 8}개</dd>
                  )}
                </>
              )}
              {!result.measure &&
                !result.vfx &&
                !result.controller &&
                !result.audioGraph &&
                !result.music &&
                !result.track &&
                !result.clip &&
                !result.posture &&
                !result.blendTree && (
                  <>
                    <dt>{result.trials ? '최종 관측 시각' : '실행 시각'}</dt>
                    <dd>{result.time}초</dd>
                    <dt>엔티티</dt>
                    <dd>{result.entities}</dd>
                    <dt>규칙</dt>
                    <dd>{result.rules}</dd>
                    <dt>{result.room ? '새 출력' : '출력'}</dt>
                    <dd>{result.outputs}</dd>
                    <dt>복구한 오류</dt>
                    <dd>{result.recovered}</dd>
                  </>
                )}
              {recent && recent.length > 0 && (
                <>
                  <dt className="source-packages">최근 출력 · {recent.length}건</dt>
                  <dd className="source-packages source-marker-events">
                    {recent.map((o, i) => (
                      <div key={i} data-marker-event>
                        <span>{o.time}초</span>
                        <span>{o.name}</span>
                        <span>{o.value}</span>
                      </div>
                    ))}
                  </dd>
                </>
              )}
              {readings && (
                <>
                  <dt className="source-packages">
                    {result.kind === 'meter' ? '초깃값 · 소리 입력 없음' : '검사 시각의 값'}
                  </dt>
                  <dd className="source-packages">
                    {readings.map(({ target, value, unit }) => (
                      <span key={target} data-signal>
                        {target} · {Number(value.toPrecision(12))} {unitLabel(unit)}
                      </span>
                    ))}
                    {result.signals && result.signals.bindings > readings.length && (
                      <span>외 {result.signals.bindings - readings.length}개</span>
                    )}
                  </dd>
                </>
              )}
              {result.plugins && (
                <>
                  <dt className="source-packages">연결한 플러그인</dt>
                  <dd className="source-packages">
                    {result.plugins.packages.map((item) => (
                      <span data-plugin key={item.id}>
                        {item.id}@{item.version}
                      </span>
                    ))}
                  </dd>
                </>
              )}
            </dl>
          )}
          {result && !result.ok && (
            <div className="source-issues">
              {!diagnostics.entries.length && <p>{result.error.message ?? result.error.code}</p>}
              {diagnostics.omitted > 0 && (
                <p data-omitted={diagnostics.omitted}>
                  처음 {diagnostics.entries.length}건을 표시합니다. {diagnostics.omitted}건은
                  생략했습니다.
                </p>
              )}
              {diagnostics.entries.map((entry, i) => (
                <button
                  key={i}
                  data-diagnostic={i}
                  aria-pressed={selected === i}
                  onClick={() => go(entry, i)}
                >
                  <span className="issue-line">
                    {entry.parent !== undefined && <CornerDownRight />}
                    {entry.branch !== undefined
                      ? '분기 ' + (entry.branch + 1)
                      : entry.parent !== undefined
                        ? '원인'
                        : matches[entry.match]}
                    <span className="spacer" />
                    {entry.start.line}행 {entry.start.column}열
                  </span>
                  {plugins && (
                    <span className="source-origin">
                      {result.document === 'plugins' ? plugins.name : main.name}
                    </span>
                  )}
                  <b>{entry.code}</b>
                  {entry.reference && entry.reference.affected > 1 ? (
                    <>
                      <ReferenceGroup site={entry.reference} />
                      {entry.referenceIncomplete && (
                        <span>검사 한도에 도달해 일부 참조만 확인했습니다.</span>
                      )}
                    </>
                  ) : (
                    entry.message && <span>{entry.message}</span>
                  )}
                  {entry.details && Object.keys(entry.details).length > 0 && (
                    <span className="issue-values">
                      <span>실패 시점의 값</span>
                      {Object.entries(entry.details).map(([key, value]) => (
                        <span key={key} data-error-detail={key}>
                          <span>{key}</span>
                          <strong>{String(value)}</strong>
                        </span>
                      ))}
                    </span>
                  )}
                  <code>{pathOf(entry.origin ?? entry.source)}</code>
                  {entry.projectionError && (
                    <span>
                      세부 위치를 찾지 못해 호출 위치를 표시합니다. ({entry.projectionError.code})
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
      <div className="source-note">
        열린 월드는 그대로 유지됩니다. 수정한 원문은 사본으로 저장하세요.<span>Ctrl / ⌘ + Enter</span>
      </div>
    </dialog>
  )
}
