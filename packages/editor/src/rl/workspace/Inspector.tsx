import { useMemo, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Report, DecisionRow, Token, TrainerEvent } from '../records'
import type { Run, SelectionReport } from '../client'
import { Branch } from './Branch'

export function signed(n: number) {
  return (n > 0 ? '+' : '') + Number(n.toFixed(4))
}

function inspect(events: TrainerEvent[], row: DecisionRow | undefined) {
  const same = (key: Token, offset = 0) =>
    row &&
    row.slot === key.slot &&
    row.generation === key.generation &&
    row.episode === key.episode &&
    row.decision === key.decision + offset
  const additions = events.filter((e) => e.kind === 'Buffered')
  const updates = events.filter((e) => e.kind === 'UpdateSucceeded')
  const gaps = events.filter((e) => e.kind === 'Gap')
  const chosen = events
    .filter((e) => e.kind === 'Selected')
    .filter((s) => s.rows.some((r) => same(r.token, 1)))
  const selection = chosen.length === 1 ? chosen[0] : undefined
  const actual = selection?.rows.find((r) => same(r.token, 1))
  const hit =
    !!row?.before &&
    actual &&
    actual.action === row.event.action &&
    actual.mask?.length === row.before.point.mask.length &&
    actual.mask.every((bit, i) => bit === row.before!.point.mask[i])
  const sample = hit ? actual : undefined
  const batch = additions.find(
    (b) =>
      b.rolloutId === selection?.rolloutId &&
      b.rowIndex === selection?.rowIndex &&
      b.rows.some((r) => r.request === row?.request && same(r.token) && same(r.previous, 1)),
  )
  // A later update can exist even if its attribution to this rollout was lost.
  const closed =
    batch &&
    events
      .filter((e) => e.kind === 'RolloutClosed')
      .find(
        (e) =>
          e.seq > batch.seq &&
          e.rolloutId === batch.rolloutId &&
          e.keys.length === 64 &&
          e.keys.some((k) => same(k)),
      )
  const started =
    closed &&
    events
      .filter((e) => e.kind === 'UpdateStarted')
      .find((e) => e.seq > closed.seq && e.rolloutId === closed.rolloutId)
  const update = started && updates.find((u) => u.seq > started.seq && u.rolloutId === started.rolloutId)
  let input: number[] | undefined
  if (sample?.input && sample.input.length < 16 * 1024) {
    try {
      const bytes = Uint8Array.from(atob(sample.input), (c) => c.charCodeAt(0))
      const view = new DataView(bytes.buffer)
      if (bytes.byteLength === row!.before!.point.observation.length * 4)
        input = Array.from({ length: bytes.length / 4 }, (_, i) => view.getFloat32(i * 4, true))
    } catch {
      /* No substitute for an invalid sample. */
    }
  }
  return { selection, sample, input, batch, update, buffered: additions.at(-1)?.buffered, updates, gaps }
}

type Evidence = ReturnType<typeof inspect>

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
            <th>모델 입력 · float32</th>
          </tr>
        </thead>
        <tbody>
          {indices.slice(from, from + 24).map((i) => (
            <tr key={i}>
              <td>
                {i} · {names?.[i]}
              </td>
              <td>{values[i]}</td>
              <td>{model?.[i] ?? '미기록'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Metrics({ evidence, report, run }: { evidence: Evidence; report: Report; run?: Run }) {
  const { sample, selection, batch, update, updates, gaps } = evidence
  const metrics = [
    ['train/policy_gradient_loss', '정책 손실', '전체 평균'],
    ['train/value_loss', '가치 손실', '전체 평균'],
    ['train/entropy_loss', '엔트로피 손실', '전체 평균'],
    ['train/approx_kl', '근사 KL', '마지막 에포크 평균'],
    ['train/loss', '결합 손실', '마지막 미니배치'],
  ]
  return (
    <div data-testid="rl-metrics">
      <div className="rl-flow">
        <div>
          환경 확정 <strong>{report.counts.steps}건</strong>
        </div>
        <ArrowRight />
        <div>
          버퍼 반영 <strong>{evidence.buffered ?? run?.buffered ?? '미기록'}</strong>
        </div>
        <ArrowRight />
        <div>
          정책 갱신{' '}
          <strong>{updates.length || (run?.updates ?? (evidence.buffered ? 0 : '미기록'))}</strong>
        </div>
      </div>
      <p>
        {sample && selection
          ? `정책 ${selection.policyRevision} · 정규화 ${selection.normRevision} (관측 ${Math.round(selection.normalization.count)}개) · 행동 ${sample.action} · 로그 확률 ${sample.logProb} · 선택 확률 ${(Math.exp(sample.logProb) * 100).toFixed(2)}% · 가치 ${sample.value}`
          : '선택한 결정의 정책 표본 미기록'}
      </p>
      <p>
        {batch ? `수집 묶음 ${batch.rolloutId} · 벡터 행 ${batch.rowIndex}` : '버퍼 위치 미기록'} ·{' '}
        {update
          ? `갱신 후 정책 ${update.policyRevision} · ${update.durationMs.toFixed(1)} ms`
          : '연결된 갱신 미기록'}
      </p>
      {gaps.map((g, i) => (
        <p className="rl-warn" key={i}>
          사건 누락 {g.first}–{g.last}
        </p>
      ))}
      {updates.length > 0 && (
        <div className="rl-plots">
          {metrics.map(([name, label, scope]) => {
            const series = updates.map((u) => u.metrics[name])
            const actual = series.filter((n): n is number => typeof n === 'number')
            const min = Math.min(...actual),
              max = Math.max(...actual)
            return (
              <div key={name} title={name}>
                <b>{label}</b>
                <small>{scope}</small>
                <svg viewBox="0 0 144 46" role="img" aria-label={label + ' · 갱신 순서'}>
                  {series.map(
                    (v, i) =>
                      typeof v === 'number' && (
                        <circle
                          key={i}
                          cx={series.length === 1 ? 72 : 6 + (i * 132) / (series.length - 1)}
                          cy={min === max ? 23 : 39 - (32 * (v - min)) / (max - min)}
                          r="3.5"
                        >
                          <title>
                            정책 {updates[i].policyRevision} · {v}
                          </title>
                        </circle>
                      ),
                  )}
                </svg>
                <code>{series.at(-1) ?? '미기록'}</code>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function Comparison({ report }: { report: Report }) {
  const { probes, changed, scores, fork, modelVerified } = report.comparison
  const [changedOnly, filter] = useState(false)
  return (
    <div className="rl-comparison">
      <section>
        <h3>같은 입력의 저장된 답</h3>
        <p>
          선택 변경{' '}
          <b>
            {changed} / {probes.length}
          </b>{' '}
          · 예정 64쌍 · {modelVerified ? '모델과 통계 확인' : '모델 재검증 불가'}
        </p>
        {probes.length > 0 && <p>정책별 정규화 통계를 사용했습니다. 경기 승수는 별도입니다.</p>}
        <label>
          <input type="checkbox" checked={changedOnly} onChange={(e) => filter(e.target.checked)} />{' '}
          변경만 보기
        </label>
        <table>
          <thead>
            <tr>
              <th>시드 · 선택</th>
              <th>갱신 전</th>
              <th>갱신 후</th>
            </tr>
          </thead>
          <tbody>
            {probes
              .filter((p) => !changedOnly || p.before !== p.after)
              .map((p) => (
                <tr data-probe={p.index} key={p.index}>
                  <td>
                    {p.seed} · {p.round}
                  </td>
                  <td>
                    {p.before} {p.beforeLabel}
                  </td>
                  <td className={p.before !== p.after ? 'rl-mint' : ''}>
                    {p.after} {p.afterLabel}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        {!probes.length && <p>비교할 수 있는 입력 쌍이 없습니다. 검증 내역을 확인하세요.</p>}
      </section>
      <section>
        <h3>한 선택 분기 · 47341</h3>
        <p>첫 행동 이후에는 양쪽이 각자 자동으로 선택합니다.</p>
        {fork.map((f, i) => (
          <p key={i}>
            {i ? '대안' : '자동'} · <code>{f.actions.join(' → ')}</code> · 보상 {signed(f.reward)}
          </p>
        ))}
        {!fork.length && <p>재생 자료 없음</p>}
        <h3>점검 경기 · 시드 110000~110003</h3>
        <table>
          <thead>
            <tr>
              <th>정책</th>
              <th>승 / 전체</th>
              <th>무 · 패</th>
              <th>보상 합계 · 평균</th>
            </tr>
          </thead>
          <tbody>
            {scores.map((s) => (
              <tr key={s.label}>
                <td>{s.label}</td>
                <td>
                  {s.wins}/{s.total}
                </td>
                <td>
                  {s.draws} · {s.losses}
                </td>
                <td>
                  {signed(s.reward)} · {s.total ? signed(s.reward / s.total) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>정책별 예정 4경기 · 무승부 포함 · 수정 경기 제외</p>
      </section>
    </div>
  )
}

export function Inspector({
  report,
  row,
  run,
  selection,
}: {
  report: SelectionReport
  row?: DecisionRow
  run?: Run
  selection?: string
}) {
  const [tab, choose] = useState(row ? 'decision' : 'evidence')
  const evidence = useMemo(() => inspect(report.trainer, row), [report.trainer, row])
  const choices = [
    ['decision', '선택 근거'],
    ['fields', '관측 ' + report.fields.length.toLocaleString('ko')],
    ['training', '수집과 갱신'],
    ['compare', '정책 비교'],
    ['branch', '한 선택 분기'],
    ['evidence', `검증 내역${report.issues.length ? ' · ' + report.issues.length : ''}`],
  ]
  return (
    <section className="rl-inspector">
      <nav aria-label="검사 항목">
        {choices.map(([id, name]) => (
          <button key={id} data-testid={'rl-' + id} aria-pressed={id === tab} onClick={() => choose(id)}>
            {name}
          </button>
        ))}
      </nav>
      <div className="rl-inspect-body" key={tab}>
        {tab === 'fields' &&
          (row?.before ? (
            <Fields
              key={row.key}
              names={report.fields}
              values={row.before.point.observation}
              model={evidence.input}
            />
          ) : (
            <p>선택 전 정보 없음</p>
          ))}
        {tab === 'training' && <Metrics evidence={evidence} report={report} run={run} />}
        {tab === 'compare' && <Comparison report={report} />}
        {tab === 'branch' &&
          (row ? (
            <Branch key={selection ?? row.key} report={report} row={row} />
          ) : (
            <p>분기할 결정을 선택하세요.</p>
          ))}
        {tab === 'decision' && row && (
          <>
            <p>
              <b>
                {row.slot} · {row.generation}세대 · 결정 {row.decision - 1} → {row.decision}
              </b>{' '}
              · 요청 {row.request} · {row.sessionRef} · 기록 {row.line}행 · {row.startByte}–{row.endByte}{' '}
              B
            </p>
            <p>
              다음 무리 · {row.event.party.dawn.units.map((u) => u.name).join(' · ')}　/　피해 ·{' '}
              {row.event.verdict.damage.join(' 대 ')}　/　누적{' '}
              {row.event.point.atUs.toLocaleString('ko')} µs
            </p>
            <p>
              직전 마스크의 허용과 금지는 게임 규칙의 판정입니다. 모델의 선택 확률은 수집과 갱신에서
              확인하세요.
            </p>
          </>
        )}
        {tab === 'evidence' && (
          <>
            <p>
              {report.task} · {report.runId} · {report.status}
            </p>
            <p>
              준비 {report.counts.preparations} · 행동 {report.counts.steps} · 종료{' '}
              {report.counts.terminals} · 마지막 초기화 {report.counts.tails} · 시도{' '}
              {report.counts.attempts} · 복구 {report.counts.recoveries}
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
        )}
      </div>
    </section>
  )
}
