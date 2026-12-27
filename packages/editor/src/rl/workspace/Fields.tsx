import type { Run, SelectionReport } from '../client'
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Report, ArenaRow } from '../records/types'
import type { Props } from '.'
function signed(n: number) {
  return (n > 0 ? '+' : '') + Number(n.toFixed(4))
}
export function Fields({
  values,
  names,
  model,
}: {
  values: readonly number[]
  names?: string[]
  model?: number[]
}) {
  const [page, move] = useState(0)
  const [query, search] = useState('')
  const indices = values
    .map((_, i) => i)
    .filter((i) => names?.[i]?.toLowerCase().includes(query.toLowerCase()) || String(i).includes(query))
  const from = page * 24
  return (
    <div className="rl-fields">
      <div className="rl-line">
        <input
          type="search"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            move(0)
          }}
          placeholder="필드 이름 또는 번호"
          aria-label="관측 필드 검색"
        />
        <span>
          {indices.length ? from + 1 : 0}–{Math.min(indices.length, from + 24)} / {indices.length}
        </span>
        <button aria-label="이전 필드" disabled={!page} onClick={() => move(page - 1)}>
          <ChevronLeft />
        </button>
        <button
          aria-label="다음 필드"
          disabled={from + 24 >= indices.length}
          onClick={() => move(page + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>필드</th>
            <th>원본 관측</th>
            {model && <th>모델 입력 · float32</th>}
          </tr>
        </thead>
        <tbody>
          {indices.slice(from, from + 24).map((i) => (
            <tr key={i}>
              <td>
                {i} · {names?.[i]}
              </td>
              <td>{values[i]}</td>
              {model && <td>{model[i] ?? '미기록'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Checks({ report }: { report: Report }) {
  return (
    <>
      <p>
        {report.task} · {report.runId} · {report.status}
      </p>
      <p>
        준비 {report.counts.preparations} · 행동 {report.counts.steps} · 종료 {report.counts.terminals} ·
        마지막 초기화 {report.counts.tails} · 시도 {report.counts.attempts} · 복구{' '}
        {report.counts.recoveries}
      </p>
      <div className="rl-checks">
        {report.checks.map((c, i) => (
          <span key={i}>
            {c.label} · {c.status}
          </span>
        ))}
      </div>
      {report.issues.map((i, k) => (
        <p key={k} className="rl-warn">
          {i.file} {i.line ? i.line + '행' : ''} · {i.message}
        </p>
      ))}
    </>
  )
}
export function Arena({ view, session, rows }: Props & { rows: ArenaRow[] }) {
  const { node, arenaIndex } = view
  const step = rows[arenaIndex]
  const mask = node.kind === 'rl-mask'
  const observation = node.kind === 'rl-observation'
  const seats = node.kind === 'rl-seats'
  const decisions = node.kind === 'rl-decisions'
  if (
    !decisions &&
    !seats &&
    !mask &&
    !observation &&
    node.kind !== 'rl-rewards' &&
    node.kind !== 'rl-checks'
  )
    return <p className="rl-prompt">이 아레나 기록에서는 지원하지 않습니다.</p>
  return (
    <section className="rl-arena" data-testid={node.kind === 'rl-seats' ? 'rl-arena-table' : undefined}>
      {(decisions || !node.decisionFrom) && (
        <div className="rl-line">
          {rows.map((r, i) => (
            <button key={i} aria-pressed={i === arenaIndex} onClick={() => session.selectArena(view, i)}>
              {i ? r.start + '~' + r.end + '틱' : '시작'}
            </button>
          ))}
        </div>
      )}
      <p>
        {step.start}~{step.end}틱 · {step.reason} · blue 보상 {signed(step.reward)}
      </p>
      {(seats || mask) && (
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
      )}
      {observation && <Fields values={step.observation} />}
      {node.kind === 'rl-checks' && <p>검증된 구간 {rows.length}개 · 두 좌석의 마스크와 관측 폭 일치</p>}
      {node.kind === 'rl-rewards' && (
        <table>
          <thead>
            <tr>
              <th>틱</th>
              <th>보상</th>
              <th>누계</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} aria-current={i === arenaIndex}>
                <td>{r.end}</td>
                <td>{signed(r.reward)}</td>
                <td>{signed(rows.slice(0, i + 1).reduce((n, r) => n + r.reward, 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export function Generic({ report, run }: { report: SelectionReport; run?: Run }) {
  if (
    !report.counts.steps &&
    report.checks.some((c) => c.label === '과제별 해석' && c.status === '지원 안 함')
  ) {
    let offset = 0
    const seats = report.seats.map((seat) => {
      const first = offset
      offset += seat.actions
      return { ...seat, first, last: offset - 1 }
    })
    return (
      <section className="rl-arena">
        <h2>일반 좌석 표</h2>
        <p>{report.task} · 확인한 선언만 표시합니다. 스텝 기록을 해석할 수 없습니다.</p>
        <table>
          <thead>
            <tr>
              <th>좌석</th>
              <th>마스크 구간</th>
              <th>행동 수</th>
            </tr>
          </thead>
          <tbody>
            {seats.map((s) => (
              <tr key={s.name}>
                <td>{s.name}</td>
                <td>
                  {s.first}–{s.last}
                </td>
                <td>{s.actions}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>관측 필드 · {report.fields.length}</h3>
        <p>{report.fields.join(' · ')}</p>
      </section>
    )
  }

  return (
    <div className="rl-inspect-body">
      <p>
        {report.counts.steps
          ? '이 실행은 에이전트별 행동이 기록되지 않았습니다.'
          : run && !report.issues.length
            ? '첫 행동을 기다리고 있습니다.'
            : '표시할 스텝이 없습니다.'}
      </p>
      <p>
        {report.status} · 준비 {report.counts.preparations}건 · 행동 {report.counts.steps}건
      </p>
    </div>
  )
}
