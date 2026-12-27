import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { Report, DecisionRow, Token, TrainerEvent } from '../records'
import type { Run } from '../client'
import { trainingCounts } from '../workspace/session'

export function signed(n: number) {
  return (n > 0 ? '+' : '') + Number(n.toFixed(4))
}

export function inspect(events: TrainerEvent[], row: DecisionRow | undefined) {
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

export function Metrics({ evidence, report, run }: { evidence: Evidence; report: Report; run?: Run }) {
  const { sample, selection, batch, update, updates, gaps } = evidence
  const counts = trainingCounts(report, run)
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
          버퍼 반영 <strong>{counts.buffered ?? '미기록'}</strong>
        </div>
        <ArrowRight />
        <div>
          정책 갱신 <strong>{counts.updates ?? '미기록'}</strong>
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

export function Comparison({ report }: { report: Report }) {
  const { probes, changed, fork, modelVerified } = report.comparison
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
      </section>
    </div>
  )
}

export function Evaluation({ report }: { report: Report }) {
  const { scores } = report.comparison
  return (
    <section>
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
      {!scores.length && <p>점검 경기 결과 미기록</p>}
    </section>
  )
}
