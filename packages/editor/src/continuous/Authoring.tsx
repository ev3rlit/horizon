import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  Box,
  Camera,
  Check,
  GitBranch,
  MessageSquare,
  X,
  LayoutGrid,
  ChevronLeft,
  RotateCcw,
  Scan,
  Maximize2,
  Minimize2,
  Trash2,
  Gamepad2,
  ArrowUp,
  PanelsTopLeft,
  Play,
  Redo2,
  Undo2,
} from 'lucide-react'
import type { Approval, Publication } from 'everlight-engine/live'
import { Surface, type Selection } from './Surface'
import type { SurfaceProjection } from './scene'
import { isDrawing } from './spatialInk'
import type { DrawingSpace } from './DrawingMode'
import { ReviewChanges } from './ReviewChanges'
import { changeDefinition, inheriting, room, startWorkspace, type Workspace } from './session'
import type { Sample } from './physics'
import { available, desk, during, projectNote, restoreDesk, type Frame } from './workspace'
import type { Wing } from './geometry'
import {
  AnnotationBar,
  Mark,
  colorOf,
  frameMeter,
  handleOf,
  labelOf,
  tools,
  type Note,
  type Tool,
} from './Annotations'
import { notifySelection, openFrameInput } from './input'
import {
  addNote,
  loadCopy,
  loadNotes,
  readView,
  rememberView,
  removeNote,
  type ReviewView,
} from './notebook'
import { useTour } from './tour'
import './authoring.css'
import './annotation.css'

const labels: Record<string, string> = {
  east: '동관 폭',
  west: '서관 폭',
  material: '마감',
  tree: '나무 X',
  light: '광량',
}
const storage = 'everlight.continuous.desk.v1'
const wings = { east: '동관', west: '서관' }
function Track({ sample, id }: { sample: Sample; id: string }) {
  return (
    <output
      data-track={id}
      data-step={sample.step}
      data-contact={sample.firstContact}
      data-passed={sample.passed}
      data-z={sample.z}
    >
      {sample.passed
        ? '통과 · ' + sample.passed
        : sample.contacts
          ? '접촉 · ' + sample.firstContact
          : sample.step
            ? '이동 중'
            : '정지'}
      <span>z {sample.z.toFixed(2)} m</span>
    </output>
  )
}
function personalURL() {
  return new URLSearchParams(location.search).has('gl') ? './continuous.html?gl' : './continuous.html'
}

type Initial = { session: Workspace; saved: Note[]; warning: string; copy?: string; resume?: ReviewView }
export function Authoring() {
  const [copy] = useState(() => new URLSearchParams(location.search).get('copy') ?? undefined)
  const [initial, open] = useState<Initial>()
  const [fault, fail] = useState('')
  useEffect(() => {
    let closed = false,
      current: Workspace | undefined
    async function prepare() {
      const header = copy === undefined ? undefined : await loadCopy(copy)
      if (closed) return
      const session = await startWorkspace(header?.world)
      if (closed) return session.close()
      current = session
      const resume = readView(copy) ?? header?.view
      try {
        const { notes, skipped } = await loadNotes(copy)
        if (!closed)
          open({
            session,
            copy,
            resume,
            saved: notes,
            warning: skipped ? '읽을 수 없는 의견 ' + skipped + '개를 제외했습니다.' : '',
          })
      } catch (error) {
        if (header) throw error
        if (!closed)
          open({
            session,
            resume,
            saved: [],
            warning: '저장한 의견을 열지 못했습니다. 브라우저의 사이트 데이터 설정을 확인하세요.',
          })
      }
    }
    void prepare().catch((e) => {
      current?.close()
      current = undefined
      if (!closed)
        fail(copy === undefined ? String(e) : '이 브라우저에서 이전 작업 사본을 열 수 없습니다.')
    })
    return () => {
      closed = true
      current?.close()
    }
  }, [copy])
  return initial ? (
    <WorkspaceView {...initial} />
  ) : (
    <div className="ca-loading" role={fault ? 'alert' : 'status'}>
      <div>
        {fault || '월드를 여는 중…'}
        {fault && copy !== undefined && (
          <p>
            <a href={personalURL()}>개인 작업 열기</a>
          </p>
        )}
      </div>
    </div>
  )
}
function WorkspaceView({ session: s, saved, warning, copy, resume }: Initial) {
  const [host] = useState(() => crypto.randomUUID())
  const [notice, warn] = useState(warning)
  const [, update] = useReducer((i: number) => i + 1, 0)
  const [panels, setPanels] = useState(() => desk())
  const [candidate, setCandidate] = useState<ReturnType<typeof desk>>()
  const [wing, choose] = useState<Wing>(resume?.passage.wing ?? 'east')
  const [level, setLevel] = useState<Wing>('east')
  const [model, setModel] = useState<Wing>('east')
  const [yawA, turnA] = useState(resume?.passage.yaw ?? 0),
    [yawB, turnB] = useState(24),
    [yawLevel, turnLevel] = useState(12)
  const [width, setWidth] = useState('4800')
  const [tree, setTree] = useState('5')
  const [common, setCommon] = useState(false)
  const [gesture, setDraft] = useState<Selection>()
  const [expanded, expand] = useState(false)
  const [interior, chooseInterior] = useState(resume?.location !== 'passage')
  const atrium = interior && !expanded
  const tour = useTour(atrium, resume?.pose)
  const [projection, setProjection] = useState<SurfaceProjection>()
  const [inputs] = useState(() => openFrameInput(s, host, 'A · 플레이'))
  const [playing, setPlaying] = useState(false)
  const [list, showList] = useState(false)
  const [visible, setVisible] = useState(true)
  const [tool, changeTool] = useState<Tool>('select')
  const [mode, setMode] = useState<DrawingSpace>(resume?.mode ?? 'screen')
  // Keep both interpretations of the original gesture until save. A mode
  // switch after rotating the camera must not pick a different surface.
  const draft = useMemo(
    () => (gesture?.ink && mode === 'screen' ? { ...gesture, ink: undefined } : gesture),
    [gesture, mode],
  )
  const [color, tint] = useState(colorOf('select') as string)
  const [meter] = useState(frameMeter)
  const [fullscreen, maximize] = useState(false)
  const composer = useRef(0)
  const [writing, setWriting] = useState(false)
  const [intent, setIntent] = useState('')
  const [notes, setNotes] = useState<Note[]>(saved)
  const [note, openNote] = useState<Note>()
  const [source, inspect] = useState<'graph' | 'property'>()
  const [span, setSpan] = useState(false)
  const [at, seek] = useState(resume?.time ?? 120)
  const [selected, setSelected] = useState<string[]>(['east'])
  const [status, report] = useState('A에서 기둥을 선택하거나 화면에 화살표를 그리세요.')
  const [approval, approve] = useState<Approval>()
  const [shown, setShown] = useState<Frame>()
  const [confirmed, confirmPair] = useState<Record<string, Frame>>({})
  const editor = useRef<HTMLInputElement>(null)
  const graph = useRef<HTMLDivElement>(null)
  const message = useRef<HTMLTextAreaElement>(null)
  // Use the confirmed pose. Rendering already coalesces camera motion; a
  // delayed timer here would lose a scene switch followed immediately by reload.
  const reviewPose = atrium ? shown?.pose : tour.pose
  useLayoutEffect(() => {
    if (!reviewPose) return
    try {
      rememberView(
        {
          location: atrium ? 'atrium' : 'passage',
          pose: reviewPose,
          passage: { wing, yaw: yawA },
          mode,
          time: at,
        },
        copy,
      )
    } catch {
      warn('마지막 시점과 고정 방식 설정을 저장하지 못했습니다.')
    }
  }, [atrium, reviewPose, wing, yawA, mode, at, copy])
  function dismiss() {
    composer.current++
    setDraft(undefined)
    setIntent('')
    openNote(undefined)
    inspect(undefined)
  }
  function select(tool: Tool) {
    dismiss()
    changeTool(tool)
    tint(colorOf(tool))
    showList(false)
    setVisible(true)
  }
  useEffect(() => {
    if (draft) message.current?.focus({ preventScroll: true })
  }, [draft])
  useEffect(() => {
    const fullscreenChanged = () => maximize(!!document.fullscreenElement)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismiss()
        showList(false)
        setPlaying(false)
        return
      }
      if (
        e.target instanceof Element &&
        e.target.closest('input,textarea,select,[contenteditable=true]')
      )
        return
      if (!e.altKey && !e.ctrlKey && !e.metaKey && /^[1-7]$/.test(e.key))
        select(tools[Number(e.key) - 1][0])
    }
    document.addEventListener('fullscreenchange', fullscreenChanged)
    document.addEventListener('visibilitychange', meter.reset)
    window.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('fullscreenchange', fullscreenChanged)
      document.removeEventListener('visibilitychange', meter.reset)
      window.removeEventListener('keydown', key)
    }
  }, [meter])
  useEffect(() => {
    let start = performance.now(),
      raf = 0
    const run = (now: number) => {
      const n = Math.min(12, Math.floor((now - start) * 0.06))
      const measure = performance.now()
      if (n > 0) {
        const motion = s.moving
        for (let i = 0; i < n; i++) s.advance()
        start += (n * 1000) / 60
        if (motion || s.tick % 6 < n) update()
      }
      meter.sample(now, performance.now() - measure, n)
      raf = requestAnimationFrame(run)
    }
    raf = requestAnimationFrame(run)
    return () => cancelAnimationFrame(raf)
  }, [s, meter])

  const a = s.doc.read(),
    b = s.b.read(),
    pair = s.pair
  const origin = note && projectNote(note, 'editor', ['e1', 'w1'], Date.now())
  const named = origin?.status === 'linked' && note?.target?.wing === model ? note : undefined
  useEffect(() => {
    if (named && source === 'graph') graph.current?.focus()
    if (named && source === 'property') editor.current?.focus()
  }, [named, source])
  const selectedTarget = draft?.choices.length === 1 ? draft.choices[0] : undefined
  const shownA = shown?.revision === a.revision
  const active = pair && confirmed.T?.revision === a.revision && confirmed.K?.revision === b.revision
  const changed = Object.keys(labels).filter((key) => a.values[key] !== b.values[key])
  const setResult = (r: Publication) => {
    report(
      r.status === 'deferred'
        ? '보류 · 운반대를 입구 밖으로 이동하세요.'
        : r.status === 'rejected'
          ? '거절 · ' + r.reason
          : r.status === 'unchanged'
            ? '변경 없음'
            : '원본에 적용됨 · r' + r.revision,
    )
    if (r.status !== 'deferred') clear()
    update()
  }
  function clear() {
    if (approval) s.doc.revoke(approval)
    approve(undefined)
    s.clear()
    confirmPair({})
  }
  const act = (fn: () => unknown) => {
    try {
      fn()
      update()
    } catch (e) {
      report(e instanceof Error ? e.message : String(e))
    }
  }
  const edit = async (fn: () => Promise<void>) => {
    try {
      await fn()
      clear()
      report('B에 저장됨 · 원본 A 유지')
      update()
    } catch (e) {
      report(String(e))
    }
  }
  const selectLevel = (value: Wing) => {
    notifySelection(panels, 'level', value, { level: setLevel, model: setModel, play: choose })
  }
  const pick = (v: Selection) => {
    if (!inputs.accepts(v.frame)) return
    inspect(undefined)
    dismiss()
    showList(false)
    setPlaying(false)
    if (v.kind === 'select' && !v.choices.length && !v.anchor) {
      report(atrium ? '물체를 선택하거나 댓글 도구로 화면에 표시하세요.' : '표시된 문틀을 선택하세요.')
      return
    }
    setVisible(true)
    const ink = isDrawing(v.kind) ? projection?.capture(v.kind, v.points) : undefined
    setDraft(v.kind === 'performance' ? { ...v, stats: meter.read() } : { ...v, ink })
    report(
      v.anchor?.label ??
        (v.kind !== 'select'
          ? labelOf(v.kind) + (ink && mode === 'space' ? ' · 공간 고정' : ' · 화면 고정')
          : v.choices.length > 1
            ? '겹친 면을 확인하세요.'
            : v.choices.length
              ? v.choices[0].instance + ' · ' + v.choices[0].surface
              : '표시된 문틀을 선택하세요.'),
    )
  }
  const saveNote = async () => {
    if (
      writing ||
      !draft ||
      (draft.kind === 'select' && !selectedTarget && !draft.anchor) ||
      !intent.trim()
    )
      return
    const ticket = composer.current
    warn('')
    setWriting(true)
    try {
      const created = await addNote(
        {
          location: atrium ? 'atrium' : 'passage',
          kind: draft.kind,
          points: draft.points,
          color: draft.color,
          stats: draft.stats,
          author: 'editor',
          frame: draft.frame,
          anchor: draft.anchor,
          ink: draft.ink,
          intent: intent.trim(),
          target: selectedTarget,
          line: draft.line,
          expires: null,
          span: span ? { clock: 'c1', start: at, end: at + 60 } : undefined,
        },
        copy,
      )
      setNotes((previous) => [...previous, created])
      if (ticket === composer.current) {
        openNote(created)
        setIntent('')
        setDraft(undefined)
      }
      report(created.id + ' · 이 브라우저에 의견을 저장했습니다.')
    } catch (error) {
      warn(
        error instanceof DOMException && error.name === 'QuotaExceededError'
          ? '저장 공간이 부족합니다. 공간을 확보한 뒤 의견을 다시 저장하세요.'
          : '의견을 저장하지 못했습니다. 사이트 데이터 설정을 확인한 뒤 다시 저장하세요.',
      )
    } finally {
      setWriting(false)
    }
  }
  async function deleteNote(item: Note) {
    if (writing) return
    const ticket = composer.current
    warn('')
    setWriting(true)
    try {
      await removeNote(item, copy)
      setNotes((previous) => previous.filter((n) => n.id !== item.id))
      if (ticket === composer.current) dismiss()
    } catch {
      warn('의견을 삭제하지 못했습니다. 다시 시도하세요.')
    } finally {
      setWriting(false)
    }
  }
  const follow = panels.follows.some(([from, to]) => from === 'level' && to === 'model')
  const showNote = (f: Note, destination?: 'graph' | 'property' | 'pin') => {
    composer.current++
    chooseInterior(f.location === 'atrium')
    if (f.location === 'atrium') {
      expand(false)
      if (f.frame.pose && (!(f.anchor || f.ink) || destination !== 'pin')) tour.recall(f.frame.pose)
    } else if (f.frame.passage && destination !== 'pin') {
      choose(f.frame.passage.wing)
      turnA(f.frame.passage.yaw)
    }
    openNote(f)
    setVisible(true)
    showList(false)
    if (destination === 'graph' || destination === 'property') expand(true)
    if (f.span) seek(f.span.start)
    setDraft(undefined)
    inspect(destination === 'pin' ? undefined : destination)
    if (f.target && projectNote(f, 'editor', ['e1', 'w1'], Date.now())?.status === 'linked') {
      setModel(f.target.wing)
      setCommon(false)
      if (destination === 'graph') graph.current?.focus()
      if (destination === 'property') editor.current?.focus()
    }
  }
  const compare = async () => {
    clear()
    try {
      await s.compare(selected.filter((k) => changed.includes(k)))
      report('T와 K에서 같은 운반대를 밀어 보세요.')
      update()
    } catch (e) {
      report(String(e))
    }
  }
  const displayA = {
    ...room(a.values),
    pose: atrium ? tour.pose : undefined,
    revision: a.revision,
    branch: 'A',
    wing,
    yaw: yawA,
    tick: s.tick,
    cart: s.passage.read(),
  }
  const displayB = {
    ...room(b.values),
    revision: b.revision,
    branch: 'B',
    wing: model,
    yaw: yawB,
    tick: b.revision,
  }
  const popup = draft ?? note
  const anchor = popup?.anchor
  const drawing = popup?.ink && projection?.drawing(popup.ink)
  const point = popup?.ink
    ? drawing?.points[drawing.handle]
    : anchor
      ? projection?.position(anchor)
      : popup && handleOf(popup)
  const [px, py] = point ?? [0, 0]
  const isTarget = draft?.kind === 'select'
  const popover = popup && point && (
    <div
      className={'ca-compose' + (px > 0.62 ? ' ca-before' : '') + (py > 0.55 ? ' ca-above' : '')}
      style={{ left: px * 100 + '%', top: py * 100 + '%' }}
      role="dialog"
      aria-label="화면 의견"
      data-object={anchor?.id}
      data-label={anchor?.label}
      data-local={anchor && JSON.stringify(anchor.local)}
      data-world={anchor && JSON.stringify(anchor.world)}
      data-triangle={anchor?.triangle}
    >
      <div className="ca-caption">
        <i style={{ background: popup.color }} />
        <strong>
          {note ? '#' + note.id.slice(1) + ' · ' : ''}
          {anchor?.label ?? labelOf(popup.kind)}
        </strong>
        <span>
          {popup.ink
            ? popup.ink.freeDepth
              ? '공간 고정 · ' + popup.ink.freeDepth + ' m'
              : '공간 고정'
            : isDrawing(popup.kind)
              ? '화면 고정'
              : anchor
                ? '물체에 고정'
                : isTarget && selectedTarget
                  ? selectedTarget.instance
                  : 'A · r' + popup.frame.revision}
        </span>
        <button aria-label="의견 닫기" onClick={dismiss}>
          <X />
        </button>
      </div>
      {draft && (
        <>
          {draft.choices.length > 1 &&
            draft.choices.map((t) => (
              <button key={t.instance} onClick={() => setDraft({ ...draft, choices: [t] })}>
                {t.instance}
              </button>
            ))}
          {draft.stats && (
            <div className="ca-values">
              {draft.stats.fps.toFixed(1)} FPS · 화면 간격 {draft.stats.frameMs.toFixed(1)} ms ·
              시뮬레이션 {draft.stats.stepMs.toFixed(2)} ms
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              saveNote()
            }}
          >
            <textarea
              ref={message}
              readOnly={writing}
              aria-label="의견"
              value={intent}
              maxLength={1200}
              rows={2}
              onChange={(e) => setIntent(e.target.value)}
              placeholder="어떤 부분을 바꿀까요?"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  saveNote()
                }
              }}
            />
            <div className="ca-compose-actions">
              <label>
                <input type="checkbox" checked={span} onChange={(e) => setSpan(e.target.checked)} />이
                시점부터 1초
              </label>
              <button
                className="ca-main"
                aria-label="의견 저장"
                title="의견 저장 (Enter)"
                disabled={writing || !intent.trim() || (isTarget && !selectedTarget && !anchor)}
              >
                <ArrowUp />
              </button>
            </div>
          </form>
        </>
      )}
      {note && (
        <>
          <p className="ca-intent">{note.intent}</p>
          {note.stats && (
            <p>
              브라우저 갱신 {note.stats.frames}프레임과 시뮬레이션 {note.stats.steps}스텝 평균 · GPU 시간
              미측정
            </p>
          )}
          {note?.target && origin?.original && (
            <div
              data-note={note.id}
              data-birth={note.target.birth}
              data-frame={note.frame.serial}
              data-revision={note.frame.revision}
              data-asset={note.target.asset}
              data-origin={note.target.sourceArg}
              data-call={note.target.call}
              data-argument={note.target.arg}
              data-part={note.target.instance}
              data-triangle={note.target.triangle}
            >
              <p>
                {note.id} · {note.frame.branch} r{note.frame.revision} · {note.target.birth} ·{' '}
                {note.target.instance} · △ {note.target.triangle}
              </p>
              <button disabled={origin.status !== 'linked'} onClick={() => showNote(note, 'graph')}>
                {note.id} 그래프 · {note.target.call} → {note.target.arg}
              </button>
              <button disabled={origin.status !== 'linked'} onClick={() => showNote(note, 'property')}>
                {note.id} 속성 · 폭 (mm)
              </button>
            </div>
          )}

          <div className="ca-compose-actions">
            <small>
              이 브라우저에 저장됨 ·{' '}
              {note.span
                ? '[' + note.span.start + ', ' + note.span.end + ') 스텝'
                : note.frame.tick + ' 스텝'}
            </small>
            <button
              aria-label="의견 삭제"
              title="의견 삭제"
              disabled={writing}
              onClick={() => void deleteNote(note)}
            >
              <Trash2 />
            </button>
          </div>
        </>
      )}
    </div>
  )
  const bar = (
    <AnnotationBar
      tool={tool}
      mode={mode}
      changeMode={setMode}
      select={select}
      color={color}
      tint={tint}
      count={notes.length}
      visible={visible}
      toggle={() => {
        dismiss()
        setVisible(!visible)
      }}
      list={list}
      show={() => {
        dismiss()
        showList(!list)
        setPlaying(false)
      }}
    />
  )
  return (
    <main
      className={expanded ? 'ca ca-work' : 'ca ca-focus'}
      data-testid="authoring"
      data-tick={s.tick}
      data-hp={String(s.hp)}
      data-key={String(s.key)}
      data-revision={a.revision}
    >
      <header className="ca-head">
        <a
          href={copy ? personalURL() : './?project=open'}
          aria-label={copy ? '개인 작업 열기' : '월드 열기'}
        >
          <ChevronLeft />
          {copy ? '개인 작업' : 'Everlight'}
        </a>
        <span className="ca-slash">/</span>
        <b>연구 시설{copy && ' · 작업 사본'}</b>
        <span className="ca-live-state">
          <i />
          {atrium ? '계단 홀' : wings[wing]} · 플레이 중
        </span>
        <div className="ca-line">
          {!expanded && (
            <>
              {atrium && (
                <button aria-label="시점 초기화" title="시점 초기화" onClick={tour.reset}>
                  <RotateCcw />
                </button>
              )}
              <button
                aria-label={atrium ? '운반대 시험' : '계단 홀'}
                title={atrium ? '운반대 시험 · 정면 보기' : '계단 홀로 돌아가기'}
                onClick={() => {
                  chooseInterior(!interior)
                  turnA(0)
                  dismiss()
                  setPlaying(false)
                  showList(false)
                }}
              >
                <Scan />
                <span>{atrium ? '운반대 시험' : '계단 홀'}</span>
              </button>
              {!atrium && (
                <button
                  aria-label="플레이 제어"
                  aria-expanded={playing}
                  onClick={() => {
                    setPlaying(!playing)
                    showList(false)
                    dismiss()
                  }}
                >
                  <Gamepad2 />
                  <span>플레이 제어</span>
                </button>
              )}
              <button
                aria-label="전체 작업 공간"
                onClick={() => {
                  if (atrium) dismiss()
                  expand(true)
                  showList(false)
                  setPlaying(false)
                }}
              >
                <LayoutGrid />
                <span>전체 작업 공간</span>
              </button>
              {document.fullscreenEnabled && (
                <button
                  aria-label={fullscreen ? '전체 화면 종료' : '전체 화면'}
                  onClick={() =>
                    void (
                      fullscreen
                        ? document.exitFullscreen()
                        : document.documentElement.requestFullscreen()
                    ).catch(() => report('전체 화면을 사용할 수 없습니다.'))
                  }
                >
                  {fullscreen ? <Minimize2 /> : <Maximize2 />}
                </button>
              )}
            </>
          )}
          {expanded && (
            <>
              <button
                onClick={() => {
                  dismiss()
                  expand(false)
                  showList(false)
                }}
              >
                <PanelsTopLeft />
                플레이 화면
              </button>
              <button
                onClick={() =>
                  act(() => {
                    localStorage.setItem(storage, JSON.stringify(panels))
                    report('배치를 저장했습니다.')
                  })
                }
              >
                배치 저장
              </button>
              <button
                onClick={() =>
                  act(() => {
                    const value = localStorage.getItem(storage)
                    if (!value) throw Error('저장된 배치가 없습니다.')
                    setCandidate(restoreDesk(JSON.parse(value)).spec)
                  })
                }
              >
                배치 열기
              </button>
              <button onClick={() => setCandidate(desk(!follow))}>배치 제안</button>
              {candidate && (
                <>
                  <span>패널 4 · 선택 연결 {candidate.follows.length} · 동관 고정</span>
                  <button
                    onClick={() =>
                      act(() => {
                        setPanels(restoreDesk(candidate).spec)
                        setCandidate(undefined)
                      })
                    }
                  >
                    배치 적용
                  </button>
                  <button onClick={() => setCandidate(undefined)}>취소</button>
                </>
              )}
            </>
          )}
        </div>
      </header>
      {notice && (
        <div className="ca-storage-notice" role="alert">
          {notice}
          <button aria-label="저장 알림 닫기" onClick={() => warn('')}>
            <X />
          </button>
        </div>
      )}
      <div className="ca-status" role="status">
        {status}
      </div>
      <div className="ca-columns">
        <div className="ca-views">
          <section className={'ca-play' + (playing ? ' ca-open' : '')}>
            <div className="ca-line ca-vitals">
              <b className="ca-live">● PLAY</b>
              <span>{(s.tick / 60).toFixed(1)} s</span>
              <span>
                체력 {String(s.hp)} · 열쇠 {String(s.key)}
              </span>
              <button disabled={Number(s.hp) <= 0} onClick={() => act(() => s.event('damage'))}>
                피해 10
              </button>
              <button disabled={Number(s.key) > 0} onClick={() => act(() => s.event('key'))}>
                열쇠 획득
              </button>
            </div>
            <Surface
              host={host}
              name="A · 플레이"
              scene={displayA}
              yaw={yawA}
              onYaw={turnA}
              picked={pick}
              tool={tool}
              color={color}
              tour={atrium ? tour : undefined}
              onProjection={setProjection}
              onFrame={(f) => {
                inputs.confirm(f)
                setShown(f)
              }}
            >
              {visible &&
                notes
                  .filter(
                    (f) =>
                      f.location === (atrium ? 'atrium' : 'passage') &&
                      during(f.span, 'c1', at) &&
                      available(f, Date.now()),
                  )
                  .map((f) => (
                    <Mark
                      key={f.id}
                      shape={f}
                      number={f.id}
                      projected={f.anchor && projection?.position(f.anchor)}
                      drawing={f.ink && projection?.drawing(f.ink)}
                      select={() => showNote(f, 'pin')}
                      focused={note === f}
                    />
                  ))}
              {draft && (
                <Mark
                  shape={draft}
                  projected={draft.anchor ? (point ?? undefined) : undefined}
                  drawing={drawing}
                />
              )}
              {popover}
            </Surface>
            {bar}
            {atrium && (
              <div className="ca-walk">
                {tool === 'select'
                  ? '클릭으로 물체 선택 · WASD 이동 · 드래그 회전 · 휠 확대'
                  : labelOf(tool) +
                    (isDrawing(tool) && mode === 'space' ? ' · 공간 고정' : ' · 화면 고정') +
                    ' · 오른쪽 드래그로 회전'}
              </div>
            )}
            <Track id="A" sample={displayA.cart} />
            <div className="ca-line ca-control">
              <select
                aria-label="플레이 대상"
                value={wing}
                onChange={(e) => choose(e.target.value as Wing)}
              >
                {Object.entries(wings).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button
                disabled={!shown || inputs.pending}
                onClick={() =>
                  act(() => {
                    const result = inputs.push(wing)
                    if (result === 'queued') report('새 입구가 표시되면 운반대를 밉니다.')
                    if (result === 'rejected') report('새 화면을 확인하고 다시 시도하세요.')
                  })
                }
              >
                <Play />
                운반대 밀기
              </button>
              <button
                disabled={!shownA}
                onClick={() => act(() => report(s.park(0, wing) ? '입구 점유 중' : '진입 불가'))}
              >
                입구 점유
              </button>
              <button
                disabled={!shownA}
                onClick={() => act(() => report(s.park(2, wing) ? '입구를 비웠습니다.' : '이동 불가'))}
              >
                입구 비우기
              </button>
            </div>
          </section>
          {expanded && (
            <>
              <section>
                <div className="ca-line">
                  <b>
                    <GitBranch /> B · 편집
                  </b>
                  <span>r{b.revision}</span>
                  <button aria-label="B 취소" onClick={() => edit(() => s.history('undo'))}>
                    <Undo2 />
                    취소
                  </button>
                  <button aria-label="B 재실행" onClick={() => edit(() => s.history('redo'))}>
                    <Redo2 />
                    재실행
                  </button>
                </div>
                <Surface
                  host={host}
                  name="B · 모델"
                  scene={displayB}
                  yaw={yawB}
                  onYaw={turnB}
                  picked={(v) => {
                    if (v.choices.length === 1) setModel(v.choices[0].wing)
                  }}
                />
                {named?.target && (
                  <div tabIndex={-1} ref={graph} data-graph={named.id} aria-label="생성 그래프">
                    <p>
                      {named.id} · {named.target.sourceArg} → {named.target.arg} (
                      {String(b.values[named.target.arg])} mm) → {named.target.call} →{' '}
                      {named.target.instance} → {named.target.surface}
                    </p>
                  </div>
                )}
                <form
                  className="ca-line"
                  onSubmit={(e) => {
                    e.preventDefault()
                    edit(() =>
                      s.edit(
                        common ? changeDefinition(b.values, Number(width)) : { [model]: Number(width) },
                      ),
                    )
                  }}
                >
                  <select
                    value={model}
                    aria-label="모델 대상"
                    onChange={(e) => setModel(e.target.value as Wing)}
                  >
                    <option value="east">동관</option>
                    <option value="west">서관</option>
                  </select>
                  <label>
                    폭{' '}
                    <input
                      type="number"
                      required
                      min="1"
                      max="7999"
                      ref={editor}
                      value={width}
                      data-property={named?.id}
                      onChange={(e) => setWidth(e.target.value)}
                    />{' '}
                    mm
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={common}
                      onChange={(e) => setCommon(e.target.checked)}
                    />
                    공통
                  </label>
                  <button className="ca-main">폭 변경</button>
                </form>
                <p>
                  영향 ·{' '}
                  {common
                    ? inheriting(b.values)
                        .map((w) => wings[w])
                        .join(' + ') || '공통 정의만'
                    : wings[model]}{' '}
                  · 동 {String(b.values.east)} / 서 {String(b.values.west)} mm
                </p>
                <p>공통 {String(b.values.common)} mm · 이 폭으로 되돌리면 다시 공통 변경을 따릅니다.</p>
              </section>
              <section>
                <div className="ca-line">
                  <b>
                    <Camera /> B · 레벨
                  </b>
                  <select
                    aria-label="레벨 대상"
                    value={level}
                    onChange={(e) => selectLevel(e.target.value as Wing)}
                  >
                    <option value="east">동관</option>
                    <option value="west">서관</option>
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      checked={follow}
                      onChange={(e) => {
                        setPanels(desk(e.target.checked))
                        if (e.target.checked) setModel(level)
                      }}
                    />
                    모델 선택 연결
                  </label>
                </div>
                <Surface
                  host={host}
                  name="B · 배치"
                  scene={{ ...displayB, overview: true, wing: level }}
                  yaw={yawLevel}
                  onYaw={turnLevel}
                  picked={(v) => {
                    if (v.choices.length === 1) selectLevel(v.choices[0].wing)
                  }}
                />
                <div className="ca-line">
                  <label>
                    나무 X{' '}
                    <input
                      type="number"
                      aria-label="나무 위치"
                      min="0"
                      max="8"
                      value={tree}
                      onChange={(e) => setTree(e.target.value)}
                    />{' '}
                    m
                  </label>
                  <button onClick={() => edit(() => s.edit({ tree: Number(tree) }))}>나무 이동</button>
                  <button
                    onClick={() =>
                      edit(() => s.edit({ material: b.values.material === 'v1' ? 'v2' : 'v1' }))
                    }
                  >
                    마감 {String(b.values.material)} 전환
                  </button>
                  <button
                    onClick={() => edit(() => s.edit({ light: b.values.light === 550 ? 900 : 550 }))}
                  >
                    광량 {String(b.values.light)} 전환
                  </button>
                </div>
              </section>
            </>
          )}
          {(list || expanded) && (
            <section className="ca-notes">
              <div className="ca-line">
                <b>
                  <MessageSquare /> 의견 {notes.length}
                </b>
                {list && (
                  <button
                    style={{ marginLeft: 'auto' }}
                    aria-label="목록 닫기"
                    onClick={() => showList(false)}
                  >
                    <X />
                  </button>
                )}
              </div>
              <div className="ca-line">
                <input
                  type="range"
                  aria-label="시간 이동"
                  min="0"
                  max="600"
                  value={at}
                  onChange={(e) => seek(Number(e.target.value))}
                />
                <span>{at} / 600</span>
              </div>
              {notes.map((f) => (
                <button
                  className="ca-note"
                  key={f.id}
                  data-current={during(f.span, 'c1', at)}
                  onClick={() => showNote(f)}
                >
                  {f.id} · {f.anchor && f.anchor.label + ' · '}
                  {isDrawing(f.kind) && (f.ink ? '공간 고정 · ' : '화면 고정 · ')}
                  {f.intent} {f.span && '[' + f.span.start + ', ' + f.span.end + ')'}
                </button>
              ))}

              {!notes.length && <p>플레이 화면에서 표시할 곳을 선택하고 의견을 남기세요.</p>}
            </section>
          )}
        </div>
        {expanded && (
          <aside>
            <h2>
              <Box /> 변경 검토
            </h2>
            <p>
              기준 r{s.b.base.revision} · B r{b.revision} → A r{a.revision}
            </p>
            <p>
              동관 고정 · {panels.pin.event} · r{panels.pin.revision}
            </p>
            <hr />
            {changed.length === 0 && <p>B에서 폭·배치·마감을 변경하세요.</p>}
            {changed.map((key) => (
              <label className="ca-change" key={key}>
                <input
                  type="checkbox"
                  checked={selected.includes(key)}
                  onChange={(e) => {
                    clear()
                    setSelected(
                      e.target.checked ? [...selected, key] : selected.filter((k) => k !== key),
                    )
                  }}
                />
                {labels[key]}{' '}
                <span>
                  {String(a.values[key])} → {String(b.values[key])}
                </span>
              </label>
            ))}
            <button
              className="ca-main ca-wide"
              disabled={!changed.some((k) => selected.includes(k))}
              onClick={() => void compare()}
            >
              선택한 변경 비교
            </button>
            {pair && (
              <>
                <ReviewChanges review={pair.review} original={a.values} />
                {pair.review.derived.length > 0 && <p>함께 갱신 · {pair.review.derived.join(', ')}</p>}
                {(['T', 'K'] as const).map((letter) => {
                  const current = letter === 'T'
                  const sample = (current ? pair.t : pair.k).read()
                  return (
                    <div key={letter}>
                      <Surface
                        host={host}
                        name={current ? 'T · 현재' : 'K · 후보'}
                        scene={{
                          ...room(current ? a.values : pair.review.values),
                          wing,
                          revision: current ? a.revision : b.revision,
                          branch: letter,
                          yaw: 0,
                          tick: sample.step,
                          cart: sample,
                        }}
                        yaw={yawA}
                        onYaw={turnA}
                        onFrame={(f) => confirmPair((last) => ({ ...last, [letter]: f }))}
                      />
                      <Track id={letter} sample={sample} />
                    </div>
                  )
                })}
                <button
                  className="ca-wide"
                  disabled={!active}
                  onClick={() => act(() => s.push(wing, true))}
                >
                  <Play />
                  동일 입력으로 밀기
                </button>
                <div className="ca-line">
                  <button
                    disabled={
                      !active ||
                      !!approval ||
                      pair.t.read().step !== 120 ||
                      pair.k.read().step !== 120 ||
                      confirmed.T.tick !== 120 ||
                      confirmed.K.tick !== 120
                    }
                    onClick={() =>
                      act(() => {
                        approve(s.doc.approve(pair.review))
                        report('승인됨 · 적용 시 현재 점유를 다시 확인합니다.')
                      })
                    }
                  >
                    <Check />
                    승인
                  </button>
                  <button
                    className="ca-main"
                    disabled={!approval || !shownA}
                    onClick={() => approval && act(() => setResult(s.doc.apply(approval)))}
                  >
                    A에 적용
                  </button>
                  <button onClick={() => act(clear)}>비교 닫기</button>
                </div>
              </>
            )}
            <hr />
            <div className="ca-line">
              <button disabled={!shownA} onClick={() => act(() => setResult(s.doc.undo()))}>
                <Undo2 />A 취소
              </button>
              <button disabled={!shownA} onClick={() => act(() => setResult(s.doc.redo()))}>
                <Redo2 />A 재실행
              </button>
            </div>
            <p>
              원본 · 동 {String(a.values.east)} / 서 {String(a.values.west)} mm
            </p>
          </aside>
        )}
      </div>
    </main>
  )
}
