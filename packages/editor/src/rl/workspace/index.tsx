import { useEffect, useRef, useState } from 'react'
import type { Root } from 'react-dom/client'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FolderOpen,
  Layers,
  LoaderCircle,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  Square,
} from 'lucide-react'
import mark from '../../../mark.svg'
import { connect, type Connection, type Run } from '../client'
import { closeImport, isDesktop, openDesktop, openFiles, verifyOffline } from '../client/import'
import { arenaRows, type Report } from '../records'
import { Fields, signed } from './Inspector'
import { Decisions } from './Decisions'
import './workspace.css'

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
const empty = { runs: [] as Run[], owner: false, connected: false, skipped: 0 }
type State = Parameters<Parameters<typeof connect>[0]>[0]

function Arena() {
  const [at, choose] = useState(1)
  let rows
  try {
    rows = arenaRows()
  } catch {
    return <p role="alert">아레나 좌석이나 틱 구간이 잘못되어 재생을 중단했습니다.</p>
  }
  const step = rows[at]
  return (
    <section className="rl-arena" data-testid="rl-arena-table">
      <h2>
        <Layers /> 아레나 · 시드 71
      </h2>
      <p>두 좌석의 직전 마스크와 같은 구간에 적용된 행동입니다.</p>
      <div className="rl-line">
        {rows.map((r, i) => (
          <button aria-pressed={i === at} key={i} onClick={() => choose(i)}>
            {i ? `${r.start}~${r.end}틱` : '0틱 · 시작'}
          </button>
        ))}
        <span>
          {step.reason} · blue 보상 {signed(step.reward)}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>좌석</th>
            <th>직전 허용 번호</th>
            <th>행동</th>
          </tr>
        </thead>
        <tbody>
          {step.seats.map((s) => (
            <tr key={s.name}>
              <td>{s.name}</td>
              <td>{s.mask.flatMap((v, i) => (v ? [i] : [])).join(' · ')}</td>
              <td>{s.action ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Fields values={step.observation} />
    </section>
  )
}

function Workspace() {
  const [status, set] = useState<State>(empty)
  const [fault, fail] = useState('')
  const [report, show] = useState<Report>()
  const [arena, toggle] = useState(false)
  const [selected, choose] = useState('')
  const [revision, revisionTo] = useState(0)
  const [confirm, confirmStop] = useState(false)
  const [busy, spin] = useState('')
  const [code, type] = useState('')
  const connection = useRef<Connection | null>(null)
  const request = useRef(0)
  const files = useRef<HTMLInputElement | null>(null)
  const run = status.runs.find((r) => r.id === selected)
  const attempt = run?.attemptId
  const generation = run?.generation
  const lastSeen = useRef('')
  const connected = status.connected
  const control = connected && status.owner && run?.canControl
  useEffect(() => {
    const c = connect((next) => {
      if (next.connected) lastSeen.current = new Date().toLocaleTimeString('ko')
      set(next)
    })
    connection.current = c
    return () => {
      request.current++
      closeImport()
      c.close()
      connection.current = null
    }
  }, [])
  useEffect(() => {
    if (!run || !connection.current) return
    // A replaced or unreadable source invalidates both panels, including pinned decisions.
    show(undefined)
    let current = true
    const off = connection.current.select(run, (next) => {
      if (current && next.runId === run.id) show(next)
    })
    return () => {
      current = false
      off()
    }
  }, [selected, attempt, generation])
  async function guard(label: string, action: () => Promise<void>) {
    const id = ++request.current
    spin(label)
    fail('')
    try {
      await action()
    } catch (e) {
      if (request.current === id)
        fail(e instanceof Error ? e.message : '실행 정보를 가져오지 못했습니다.')
    } finally {
      if (request.current === id) spin('')
    }
  }
  function switchRun(id: string) {
    if (selected === id) return
    show(undefined)
    toggle(false)
    confirmStop(false)
    closeImport()
    choose(id)
  }
  function open(input?: File[]) {
    void guard('기록 검사 중', async () => {
      const result = input ? await openFiles(input) : await openDesktop()
      if (!result) return
      choose('')
      toggle(false)
      confirmStop(false)
      show(result)
      revisionTo((v) => v + 1)
    })
  }
  const disabled = !!busy || !!run?.pending
  function issue(op: 'pause' | 'resume' | 'stop') {
    if (!run || !control) return
    confirmStop(false)
    void guard('접수 확인 중', () => connection.current!.command(run, op))
  }
  const active = status.runs.some(
    (r) =>
      ['starting', 'running', 'paused', 'checking', 'stopping'].includes(r.phase) &&
      r.phase !== 'attached',
  )
  const openButton = (
    <button
      data-testid="rl-open"
      disabled={!!busy}
      onClick={() => (isDesktop ? open() : files.current?.click())}
    >
      <FolderOpen /> 기록 열기
    </button>
  )
  const arenaButton = (
    <button
      data-testid="rl-arena"
      disabled={!!busy}
      onClick={() => {
        switchRun('')
        closeImport()
        show(undefined)
        toggle(true)
        fail('')
      }}
    >
      <Layers /> 아레나 예제
    </button>
  )
  const library = !arena && !selected && !report
  return (
    <main className="rl-editor" data-testid="rl-editor">
      <header className="rl-head">
        <img src={mark} alt="" />
        <strong>Everlight</strong>
        <span>/</span>
        <h1>강화학습</h1>
        <span className="rl-connection" data-online={connected}>
          <Radio />{' '}
          {connected
            ? status.owner
              ? '관리자 연결 · 소유자'
              : '관리자 연결 · 열람자'
            : selected
              ? '연결 끊김 · 마지막 확인 ' + lastSeen.current
              : '오프라인'}
        </span>
        {!library && (
          <>
            {arenaButton}
            {openButton}
          </>
        )}
        {!isDesktop && (
          <a href="?project=open">
            <ArrowLeft /> 월드 열기
          </a>
        )}
      </header>
      <input
        type="file"
        hidden
        multiple
        data-testid="rl-files"
        aria-label="실행 폴더 선택"
        ref={files}
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          const list = Array.from(e.currentTarget.files ?? [])
          e.currentTarget.value = ''
          if (list.length) open(list)
        }}
      />
      {(connected || status.runs.length > 0) && (
        <div className="rl-tools">
          <select
            aria-label="등록된 실행"
            value={selected}
            disabled={!!busy || !status.runs.length}
            onChange={(e) => switchRun(e.target.value)}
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
          {status.owner ? (
            <>
              <span>Spellimals · CPU · 시드 71</span>
              <button
                data-testid="rl-start"
                className="rl-primary"
                disabled={!!busy || active || !connected}
                onClick={() =>
                  void guard('시작 요청 중', async () => switchRun(await connection.current!.start()))
                }
              >
                <Play /> 새 학습 시작
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void guard('소유권 확인 중', async () => {
                  await connection.current!.claim(code.trim())
                  type('')
                })
              }}
            >
              <input
                aria-label="실행 소유자 코드"
                type="password"
                autoComplete="off"
                data-testid="rl-code"
                placeholder="터미널의 일회용 코드"
                value={code}
                onChange={(e) => type(e.target.value)}
              />
              <button data-testid="rl-claim" disabled={!connected || !!busy || !code.trim()}>
                <ShieldCheck /> 소유자 연결
              </button>
            </form>
          )}
          {control && run && (
            <>
              <span className="rl-grow" />
              {run.phase === 'paused' ? (
                <button data-testid="rl-resume" disabled={disabled} onClick={() => issue('resume')}>
                  <Play /> 학습 계속
                </button>
              ) : (
                <button
                  data-testid="rl-pause"
                  disabled={disabled || run.phase !== 'running'}
                  onClick={() => issue('pause')}
                >
                  <Pause /> 학습 일시정지
                </button>
              )}
              {confirm ? (
                <>
                  <span>진행 중인 학습을 끝낼까요?</span>
                  <button
                    data-testid="rl-confirm-stop"
                    className="rl-danger"
                    disabled={disabled}
                    onClick={() => issue('stop')}
                  >
                    종료 확인
                  </button>
                  <button onClick={() => confirmStop(false)}>취소</button>
                </>
              ) : (
                <button
                  data-testid="rl-stop"
                  disabled={disabled || !['running', 'paused'].includes(run.phase)}
                  onClick={() => confirmStop(true)}
                >
                  <Square /> 학습 종료
                </button>
              )}
            </>
          )}
        </div>
      )}
      {(busy || status.error || fault || run?.error || run?.pending || status.skipped > 0) && (
        <div className="rl-notice" role="status">
          {busy && (
            <>
              <LoaderCircle className="rl-loader" />
              {busy}
            </>
          )}
          {run?.pending && <span>접수됨 · {run.pending} 적용 대기</span>}
          {status.skipped > 0 && <span>교체된 요약 {status.skipped}건</span>}
          <span className="rl-warn">{fault || run?.error || status.error}</span>
        </div>
      )}
      {library ? (
        <div className="rl-home">
          <section>
            <div className="rl-kicker">
              <Activity /> 학습 기록
            </div>
            <h2>
              한 번의 선택에서
              <br />
              정책 갱신까지
            </h2>
            <p>
              실험 폴더에서 손패와 전투 결과를 나란히 살펴보세요.
              <br />
              기록을 여는 데 Python이나 학습 서버는 필요하지 않습니다.
            </p>
            <div className="rl-line">
              {openButton}
              {arenaButton}
            </div>
            {status.runs.length > 0 ? (
              <>
                <h3>등록된 실행</h3>
                {status.runs.map((r) => (
                  <button
                    key={r.id}
                    className="rl-run"
                    data-testid={'rl-run-' + r.id}
                    disabled={!!busy}
                    onClick={() => switchRun(r.id)}
                  >
                    <Radio />
                    <code>{r.id.slice(0, 8)}</code>
                    {phase[r.phase] ?? r.phase} · {r.steps}건<ChevronRight />
                  </button>
                ))}
              </>
            ) : (
              <p className="rl-tip">
                진행 중인 학습을 보려면 로컬 실행 관리자에서 연결하세요. <ArrowRight />
              </p>
            )}
          </section>
        </div>
      ) : arena ? (
        <Arena />
      ) : (
        <>
          <div className="rl-summary">
            <b>{report?.task && report.task !== 'spellimals-draft-v1' ? report.task : 'Spellimals'}</b>
            <code title={report?.runId ?? selected}>{(report?.runId ?? selected).slice(0, 8)}</code>
            <span>{run ? (phase[run.phase] ?? run.phase) : '저장된 기록'}</span>
            <span data-testid="rl-status">{report?.status ?? '기록 대기'}</span>
            <span className="rl-grow" />
            <span>
              환경 <strong>{run?.steps ?? report?.counts.steps ?? 0}</strong>
            </span>
            {run ? (
              <>
                <span>
                  수집 <strong>{run.buffered}</strong>
                </span>
                <span>
                  갱신 <strong>{run.updates}</strong>
                </span>
              </>
            ) : (
              !selected && (
                <button
                  disabled={!!busy}
                  onClick={() =>
                    void guard('모든 전투 재생 검산 중', async () => show(await verifyOffline()))
                  }
                >
                  <CheckCircle2 /> 게임 재생 검산
                </button>
              )
            )}
          </div>
          {report ? (
            <Decisions key={selected + ':' + (attempt ?? revision)} report={report} run={run} />
          ) : (
            <div className="rl-empty">
              <Activity />
              <p>실행 기록을 기다리고 있습니다.</p>
            </div>
          )}
        </>
      )}
    </main>
  )
}

export function mount(root: Root) {
  document.title = 'Everlight · 강화학습'
  root.render(<Workspace />)
}
