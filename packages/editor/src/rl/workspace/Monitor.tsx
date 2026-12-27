import { lazy, Suspense, useMemo, useState } from 'react'
import { Checkpoints, Metrics, NoData, Returns } from '../platform/Charts'
import { ParallelEnvironments, EnvironmentView, StepNavigation } from '../platform/Environment'
import type { Step } from '../platform/types'
import { transition } from '../spellimals/history'
import { useDetail } from '../spellimals/useDetail'
import { Fields, Generic } from './Fields'
import type { Props } from '.'

// Only installed adapters can mount a game viewer. A portable record's task
// name never turns into a module specifier or a claim of live frames.
const SpellimalsWorld = lazy(() => import('../spellimals/World'))

function Watch({ view, session }: Props) {
  const { node, source, step, selected, run } = view
  const report = source?.report
  const [inspect, setInspect] = useState(false)
  const available = report?.adapter === 'spellimals' || run?.worldView?.kind === 'spellimals-v1'
  const game = available && !inspect
  const remote = report?.adapter === 'spellimals' && report.detail
  const needRow = report?.adapter === 'spellimals' && !(view.live && game)
  const detail = useDetail(needRow ? report : undefined, selected)
  const frame = remote && detail?.row ? transition(detail.row, report.seats[0]?.name ?? 'dawn') : step
  const steps = source?.history?.steps ?? []
  const pinned = node.cursor.fixed || node.cursor.follow === false
  return (
    <>
      {(available || pinned) && (
        <div className="rl-watch-tools">
          {available && (
            <>
              <button aria-pressed={game} onClick={() => setInspect(false)}>
                게임 화면
              </button>
              <button aria-pressed={inspect} onClick={() => setInspect(true)}>
                관측값
              </button>
            </>
          )}
          {pinned && (
            <button className="rl-follow" onClick={() => session.follow(view)}>
              최신 따라가기
            </button>
          )}
          {game && view.live && step && !pinned && (
            <button className="rl-follow" onClick={() => session.selectStep(view, step)}>
              최근 스텝 재생
            </button>
          )}
          {game && !node.decisionFrom && (
            <select
              aria-label="관전 월드"
              value={view.slot ?? ''}
              onChange={(e) => {
                const slot = e.target.value
                if (run?.worldView) session.selectWorld(view, slot)
                else {
                  const last = steps.findLast((s) => s.slot === slot)
                  if (last) session.selectStep(view, last, true)
                }
              }}
            >
              {(run?.worldView?.slots ?? [...new Set(steps.map((s) => s.slot))]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {detail?.error && <p className="rl-warn">{detail.error}</p>}
      {game ? (
        <div
          className="rl-environment rl-watch"
          data-testid="rl-environment"
          data-slot={view.slot}
          data-rl-key={step?.key}
        >
          <Suspense fallback={<NoData>게임 화면 준비 중…</NoData>}>
            <SpellimalsWorld view={view} session={session} row={detail?.row} />
          </Suspense>
          {!view.live && step && (
            <StepNavigation
              steps={steps}
              selected={step}
              onSelect={(s) => session.selectStep(view, s)}
            />
          )}
        </div>
      ) : (
        <>
          {!available && (
            <p className="rl-observation-note">
              게임 화면을 제공하지 않는 기록입니다. 관측값을 표시합니다.
            </p>
          )}
          <EnvironmentView
            steps={steps}
            selected={frame}
            fields={report?.fields ?? []}
            loading={!!remote && !!step && !detail}
            onSelect={(row) => session.selectStep(view, row)}
          />
        </>
      )}
    </>
  )
}

export function Monitor(props: Props) {
  const { session, view } = props
  const { node, source, step, run } = view
  const history = source?.history
  if (node.kind === 'rl-environment' && (history || run?.worldView)) return <Watch {...props} />
  if (node.kind === 'rl-environments' && (history || run?.worldView))
    return (
      <ParallelEnvironments
        steps={history?.steps ?? []}
        selected={step}
        select={(row) => session.selectStep(view, row, true)}
        rooms={
          run?.worldView && {
            slots: run.worldView.slots,
            active: view.slot,
            choose: (slot) => session.selectWorld(view, slot),
          }
        }
      />
    )
  if (!history)
    return source?.report ? (
      <Generic report={source.report} run={run} />
    ) : (
      <NoData>학습 기록을 기다리고 있습니다.</NoData>
    )
  switch (node.kind) {
    case 'rl-returns':
      return <Returns history={history} />
    case 'rl-metrics':
      return <Metrics history={history} />
    case 'rl-checkpoints':
      return <Checkpoints history={history} />
  }
  return null
}

// Page through source order. Only steps in one episode contribute to its running sum.
function StepList({ session, view, steps }: { steps: Step[] } & Props) {
  const [page, move] = useState(0)
  const sum = view.node.kind === 'rl-rewards'
  const totals = useMemo(() => {
    if (!sum) return []
    const running = new Map<string, number>()
    return steps.map((s) => {
      const id = JSON.stringify([s.sessionRef, s.slot, s.generation, s.episode])
      const value = (running.get(id) ?? 0) + s.reward
      if (s.terminal) running.delete(id)
      else running.set(id, value)
      return value
    })
  }, [sum, steps])
  const start = page * 50
  return (
    <div className="rl-arena">
      {view.mismatch && <p className="rl-warn">다른 실행의 선택 · 강조 해제</p>}
      <div className="rl-line">
        <button disabled={!page} onClick={() => move(page - 1)}>
          이전
        </button>
        <span>
          {start + 1}–{Math.min(steps.length, start + 50)} / {steps.length}
        </span>
        <button disabled={start + 50 >= steps.length} onClick={() => move(page + 1)}>
          다음
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>환경 · 에피소드 / 스텝</th>
            <th>보상</th>
            {sum && <th>누계</th>}
          </tr>
        </thead>
        <tbody>
          {steps.slice(start, start + 50).map((s, i) => (
            <tr key={s.key}>
              <td>
                <button
                  title={s.sessionRef + ' · ' + s.key}
                  aria-pressed={view.step?.key === s.key}
                  onClick={() => session.selectStep(view, s)}
                >
                  {s.slot} · {s.episode} / {s.decision}
                </button>
              </td>
              <td>{s.reward}</td>
              {sum && <td>{Number(totals[start + i].toPrecision(6))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Inspect(props: Props) {
  const { view, session } = props
  const { source, step, node } = view
  const steps = source!.history!.steps
  if (!steps.length) return <NoData>기록된 스텝이 없습니다.</NoData>
  if (node.kind === 'rl-decisions' || node.kind === 'rl-rewards')
    return <StepList {...props} steps={steps} />
  if (!['rl-mask', 'rl-seats', 'rl-observation'].includes(node.kind))
    return <NoData>이 도구는 Spellimals 학습 기록에만 사용할 수 있습니다.</NoData>
  if (!step) return <NoData>환경에서 스텝을 선택하세요.</NoData>
  const index = steps.indexOf(step)
  return (
    <div className="rl-arena">
      {!node.decisionFrom && (
        <div className="rl-line">
          <button disabled={index <= 0} onClick={() => session.selectStep(view, steps[index - 1])}>
            이전
          </button>
          <span>
            {step.slot} · {step.episode} / {step.decision}
          </span>
          <button
            disabled={index >= steps.length - 1}
            onClick={() => session.selectStep(view, steps[index + 1])}
          >
            다음
          </button>
        </div>
      )}
      {node.kind === 'rl-observation' ? (
        step.observation?.length ? (
          <Fields values={step.observation} names={source?.report?.fields} />
        ) : (
          <p>관측값 미기록</p>
        )
      ) : step.agents?.length ? (
        <table>
          <thead>
            <tr>
              <th>에이전트</th>
              <th>행동</th>
              <th>허용 행동</th>
            </tr>
          </thead>
          <tbody>
            {step.agents.map((a) => (
              <tr key={a.name}>
                <td>{a.name}</td>
                <td>{a.action ?? '미기록'}</td>
                <td>
                  {a.mask ? a.mask.flatMap((v, i) => (v ? [i] : [])).join(', ') || '없음' : '미기록'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>에이전트별 행동 미기록</p>
      )}
    </div>
  )
}
