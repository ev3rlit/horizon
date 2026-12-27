import { lazy, Suspense, useRef, useState, useSyncExternalStore } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Layers,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  Square,
  BookOpen,
  GalleryHorizontal,
  Swords,
  Grid3X3,
  ChartLine,
  Cable,
  type LucideIcon,
} from 'lucide-react'
import type { Editor } from '../../model/editor'
import { isDesktop, type Run } from '../client'
import {
  TrainingSession,
  trainingSession,
  trainingCounts,
  type View,
  type Source,
  needsDecision,
} from './session'
import { Arena, Checks, Generic } from './Fields'
import { monitorPanels } from '../../panels/training'
import { Monitor, Inspect } from './Monitor'
import './workspace.css'
import '../platform/environment.css'
import '../platform/monitor.css'

const Sample = lazy(() => import('../spellimals/Sample'))

const phase: Record<string, string> = {
  starting: '준비 중',
  running: '수집 중',
  paused: '일시정지',
  stopping: '종료 중',
  checking: '점검 중',
  completed: '완료',
  interrupted: '중단',
  failed: '실패',
  attached: '읽기 전용',
}
export type Props = { session: TrainingSession; view: View }
function label(s: Source) {
  if (s.arena) return '아레나 · 시드 71'
  if (s.managed) return s.managed.id.slice(0, 8)
  return '기록 ' + s.id + ' · ' + s.report?.runId.slice(0, 8)
}

function Connect({ session, view }: Props) {
  const { status } = session
  return status.connected ? (
    <span className="rl-connection" data-online="true">
      <Radio /> {status.owner ? '관리자 연결 · 소유자' : '관리자 연결 · 열람자'}
    </span>
  ) : (
    <button
      data-testid={view.node.runFrom ? 'rl-control-connect' : 'rl-connect'}
      onClick={() => session.connect(view.node)}
    >
      <Radio />
      {view.node.manager && !status.error ? '관리자 연결 중' : '관리자 연결'}
    </button>
  )
}

function Picker({ session, view }: Props) {
  const files = useRef<HTMLInputElement>(null)
  const { node, run, source } = view
  const { status } = session
  const local = session.sources().filter((s) => s.file)
  return (
    <>
      <div className="rl-tools">
        <button
          data-testid="rl-open"
          className="rl-primary"
          onClick={() => (isDesktop ? void session.open(node) : files.current?.click())}
        >
          <FolderOpen />
          기록 열기
        </button>
        <input
          type="file"
          multiple
          hidden
          ref={files}
          data-testid="rl-files"
          aria-label="실행 폴더 선택"
          {...{ webkitdirectory: '' }}
          onChange={(e) => {
            const list = Array.from(e.currentTarget.files ?? [])
            e.currentTarget.value = ''
            if (list.length) void session.open(node, list)
          }}
        />
        {node.kind === 'rl-source' && (
          <button
            data-testid="rl-arena"
            aria-pressed={!!source?.arena}
            onClick={() => session.arena(node)}
          >
            <Layers /> 아레나 예제
          </button>
        )}
        <Connect session={session} view={view} />
        {(status.connected || status.runs.length > 0) && (
          <select
            aria-label="등록된 실행"
            disabled={!status.connected || !status.runs.length}
            value={run?.id ?? ''}
            onChange={(e) => {
              const r = status.runs.find((r) => r.id === e.target.value)
              if (r) session.load(node, r)
            }}
          >
            <option value="" disabled>
              {status.runs.length ? '실행 선택' : '등록된 실행 없음'}
            </option>
            {status.runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id.slice(0, 8)} · {phase[r.phase] ?? r.phase}
              </option>
            ))}
          </select>
        )}
        {local.some((s) => s !== source) && (
          <select
            aria-label="열어 둔 기록"
            value={source?.file ? source.id : ''}
            onChange={(e) =>
              session.choose(
                node,
                local.find((s) => s.id === Number(e.target.value)),
              )
            }
          >
            <option value="" disabled>
              열어 둔 기록
            </option>
            {local.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
        )}
        {source && <button onClick={() => session.choose(node)}>선택 해제</button>}
      </div>
      {node.loading && (
        <div className="rl-notice">
          기록 검사 중…
          <button onClick={() => node.loading?.closeImport()}>취소</button>
        </div>
      )}
      {node.error && (
        <p className="rl-notice rl-warn" role="alert">
          {node.error}
        </p>
      )}
    </>
  )
}

function Verify({ session, source }: { session: TrainingSession; source: Source }) {
  if (!source.file || source.report?.adapter !== 'spellimals') return null
  return (
    <>
      <button disabled={source.verifying} onClick={() => void session.verify(source)}>
        <CheckCircle2 /> {source.verifying ? '전투 검산 중…' : '게임 재생 검산'}
      </button>
      {source.error && (
        <span className="rl-warn" role="alert">
          {source.error}
        </span>
      )}
    </>
  )
}

function SourceTool({ session, view }: Props) {
  const { source, run } = view
  const report = source?.report
  const counts = trainingCounts(report, run)
  return (
    <>
      <Picker session={session} view={view} />
      {source && (
        <div className="rl-summary">
          <b>{report?.task ?? (source.arena ? '아레나' : '기록 대기')}</b>
          <code title={report?.runId ?? run?.id}>{label(source)}</code>
          {!run && !source.arena && report?.status !== '저장된 기록' && <span>저장된 기록</span>}
          {run?.phase === 'attached' && <span>읽기 전용</span>}
          <span data-testid="rl-status">
            {run && run.phase !== 'attached'
              ? (phase[run.phase] ?? run.phase)
              : (report?.status ?? (source.arena ? '2좌석' : '기록 대기'))}
          </span>
          {!source.arena && (
            <span>
              환경 스텝 <strong>{counts.steps ?? '미기록'}</strong>
            </span>
          )}
          {!source.arena && (
            <>
              <span>
                수집 <strong>{counts.buffered ?? '미기록'}</strong>
              </span>
              <span>
                갱신 <strong>{counts.updates ?? '미기록'}</strong>
              </span>
            </>
          )}
          {source.history?.elapsedMs && (
            <span>
              평균{' '}
              <strong>
                {((source.history.steps.length * 1000) / source.history.elapsedMs).toLocaleString('ko', {
                  maximumFractionDigits: 1,
                })}
              </strong>{' '}
              스텝/초
            </span>
          )}
          {!!report?.issues.length && (
            <span className="rl-warn" title={report.issues[0].message}>
              기록 경고 {report.issues.length}건
            </span>
          )}
          {view.node.kind === 'rl-source' && <Verify session={session} source={source} />}
        </div>
      )}
      {!source && !view.node.loading && (
        <p className="rl-prompt">실행 폴더를 열거나 관리자를 연결해 기록을 선택하세요.</p>
      )}
    </>
  )
}
function RunControl({ session, view }: Props) {
  const [presetId, setPreset] = useState('')
  const [code, setCode] = useState('')
  const [confirm, setConfirm] = useState<Run>()
  const { node, run } = view
  const {
    busy,
    started,
    status: { owner, connected, runs, presets = [] },
  } = session
  const preset = presets.length === 1 ? presets[0] : presets.find((p) => p.id === presetId)
  const active = runs.some((r) =>
    ['starting', 'running', 'paused', 'stopping', 'checking'].includes(r.phase),
  )
  const disabled = !!busy || !!run?.pending || !connected
  return (
    <>
      <div className="rl-tools">
        {node.runFrom && !connected && <Connect session={session} view={view} />}
        {owner ? (
          <>
            {presets.length > 1 ? (
              <select
                aria-label="학습 설정"
                value={preset?.id ?? ''}
                onChange={(e) => setPreset(e.target.value)}
              >
                <option disabled value="">
                  학습 설정 선택
                </option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            ) : (
              <span>{preset?.title ?? '등록된 학습 설정 없음'}</span>
            )}
            {presets.length > 0 && (
              <button
                data-testid="rl-start"
                className="rl-primary"
                disabled={!!busy || !connected || active || !preset}
                onClick={() => void session.control(node, 'start', '', undefined, preset?.id)}
              >
                <Play /> 새 학습 시작
              </button>
            )}
            {run && run.canControl && (
              <>
                {run.phase === 'paused' ? (
                  <button
                    data-testid="rl-resume"
                    disabled={disabled}
                    onClick={() => void session.control(node, 'resume', '', run)}
                  >
                    <Play />
                    학습 계속
                  </button>
                ) : (
                  <button
                    data-testid="rl-pause"
                    disabled={disabled || run.phase !== 'running'}
                    onClick={() => void session.control(node, 'pause', '', run)}
                  >
                    <Pause />
                    학습 일시정지
                  </button>
                )}
                {confirm && confirm.id === run.id && confirm.attemptId === run.attemptId ? (
                  <>
                    <span>{run.id.slice(0, 8)} 실행을 끝낼까요?</span>
                    <button
                      data-testid="rl-confirm-stop"
                      className="rl-danger"
                      disabled={disabled}
                      onClick={() => {
                        setConfirm(undefined)
                        void session.control(node, 'stop', '', confirm)
                      }}
                    >
                      종료 확인
                    </button>
                    <button onClick={() => setConfirm(undefined)}>취소</button>
                  </>
                ) : (
                  <button
                    data-testid="rl-stop"
                    disabled={disabled || !['running', 'paused'].includes(run.phase)}
                    onClick={() => setConfirm(run)}
                  >
                    <Square /> 학습 종료
                  </button>
                )}
              </>
            )}
          </>
        ) : connected ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void session.control(node, 'claim', code)
              setCode('')
            }}
          >
            <input
              aria-label="실행 소유자 코드"
              type="password"
              autoComplete="off"
              data-testid="rl-code"
              placeholder="터미널의 일회용 코드"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button data-testid="rl-claim" disabled={!code.trim() || !!busy}>
              <ShieldCheck /> 소유자 연결
            </button>
          </form>
        ) : null}
        {run
          ? node.kind === 'rl-control' && (
              <span>
                {run.id.slice(0, 8)} · {phase[run.phase] ?? run.phase}
                {!run.canControl && run.phase !== 'attached' && ' · 읽기 전용'}
              </span>
            )
          : !connected && <span>관리자를 연결하면 학습을 시작할 수 있습니다.</span>}
        {started && run?.id !== started && (
          <button
            data-testid="rl-open-started"
            disabled={!connected || !runs.some((r) => r.id === started)}
            onClick={() => session.viewStarted(node)}
          >
            {started.slice(0, 8)} 열람
          </button>
        )}
      </div>
      {(busy || session.fault || run?.pending) && (
        <div className="rl-notice" role="status">
          {busy}
          {run?.pending && <span>접수됨 · {run.pending} 적용 대기</span>}
          <span className="rl-warn">{session.fault}</span>
        </div>
      )}
    </>
  )
}

const prompts: Record<string, [LucideIcon, string]> = {
  'rl-decisions': [BookOpen, '환경별 스텝과 행동을 살펴봅니다.'],
  'rl-environments': [Layers, '실행을 선택하면 병렬 환경이 표시됩니다.'],
  'rl-environment': [Radio, '환경을 선택하면 관측값과 행동을 볼 수 있습니다.'],
  'rl-returns': [ChartLine, '에피소드가 끝나면 보상 합계와 이동평균이 표시됩니다.'],
  'rl-metrics': [ChartLine, '학습기가 보고한 지표를 표시합니다.'],
  'rl-checkpoints': [BookOpen, '기록에 포함된 모델 식별자를 표시합니다.'],
  'rl-hand': [GalleryHorizontal, '결정 직전의 손패와 선택한 카드를 확인할 수 있습니다.'],
  'rl-replay': [Swords, '선택한 행동 이후의 전투를 재생할 수 있습니다.'],
  'rl-mask': [Grid3X3, '선택할 수 있는 행동과 금지 사유를 표시합니다.'],
  'rl-rewards': [ChartLine, '여정별 누적 보상을 비교할 수 있습니다.'],
}
function AwaitInput({ kind, connected }: { kind: string; connected: boolean }) {
  const [Icon, hint] = prompts[kind] ?? [Cable, '연결한 도구에서 실행을 선택하세요.']
  return (
    <div className="rl-prompt">
      <Icon aria-hidden="true" />
      <span>{connected ? hint : '표시할 실행이나 기록을 선택하세요.'}</span>
    </div>
  )
}

function Body({ view, session }: Props) {
  const { node, source, run } = view
  const { kind } = node
  const props = { view, session }
  if (kind === 'rl-source') return <SourceTool {...props} />
  if (kind === 'rl-session')
    return (
      <div className="rlm-session">
        <div>
          <SourceTool {...props} />
        </div>
        {(session.status.connected || session.fault) && (
          <div>
            <RunControl {...props} />
          </div>
        )}
      </div>
    )
  const connected = needsDecision(kind) ? node.decisionFrom : node.runFrom
  const report = source?.report
  const content = () => {
    if (kind === 'rl-control') return <RunControl {...props} />
    if (!source) return <AwaitInput kind={kind} connected={!!connected} />
    if (monitorPanels.some((p) => p.id === kind)) return <Monitor {...props} />
    if (source.arena) return <Arena {...props} rows={source.arena} />
    if (!report) return <p className="rl-prompt">학습 기록을 기다리고 있습니다.</p>
    if (kind === 'rl-checks')
      return (
        <div className="rl-inspect-body">
          <Verify session={session} source={source} />
          <Checks report={report} />
        </div>
      )
    if (report.adapter === 'spellimals')
      return (
        <Suspense fallback={<p className="rl-prompt">예제 불러오는 중…</p>}>
          <Sample {...props} />
        </Suspense>
      )
    if (!report.training) return <Generic report={report} run={run} />
    return <Inspect {...props} />
  }
  return (
    <>
      {!connected && <Picker {...props} />}
      {content()}
    </>
  )
}

export function TrainingTool({ editor, id }: { editor: Editor; id: string }) {
  const session = trainingSession(editor)
  useSyncExternalStore(session.subscribe, session.snapshot)
  const view = session.view(id)
  if (!view) return null
  const { node, source, run } = view
  const { status } = session
  const managed = source?.managed || node.manager || node.kind === 'rl-control'
  return (
    <section
      className="rl-tool"
      data-rl-kind={node.kind}
      data-rl-id={id}
      aria-label={editor.definition(id).title}
      tabIndex={0}
      onKeyDown={(e) => {
        if (
          e.ctrlKey ||
          e.altKey ||
          e.metaKey ||
          e.shiftKey ||
          (e.target as HTMLElement).closest('input,select,textarea,[contenteditable]')
        )
          return
        if (e.key === ' ' && node.kind === 'rl-replay' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          e.currentTarget.querySelector<HTMLButtonElement>('.rl-transport button')?.click()
        } else if (
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
          view.selected &&
          (node.kind === 'rl-decisions' || needsDecision(node.kind))
        ) {
          const rows = source!.rows.filter(
            (r) => r.slot === view.selected?.slot && r.sessionRef === view.selected.sessionRef,
          )
          const row = rows[rows.indexOf(view.selected) + (e.key === 'ArrowLeft' ? -1 : 1)]
          e.preventDefault()
          if (row) session.select(view, row)
        }
      }}
    >
      {managed &&
        ((!status.connected && session.lastSeen) ||
          status.error ||
          run?.error ||
          status.skipped > 0) && (
          <div className="rl-notice" role="status">
            {!status.connected && session.lastSeen && (
              <span>연결 끊김 · 마지막 확인 {session.lastSeen}</span>
            )}
            {status.skipped > 0 && <span>교체된 요약 {status.skipped}건</span>}
            <span className="rl-warn">{run?.error ?? status.error}</span>
          </div>
        )}
      <Body
        key={JSON.stringify([node.origin, node.runFrom, node.decisionFrom])}
        session={session}
        view={view}
      />
    </section>
  )
}
