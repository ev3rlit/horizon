import { useDetail } from './useDetail'
import { useMemo, useState } from 'react'
import { BookOpen, Check, ChevronLeft, ChevronRight, Pin, Radio, Search } from 'lucide-react'
import { cards } from '../../../../../examples/spellimals/cards'
import type { DecisionRow } from '../records'
import type { TimelineRow, SelectionReport } from '../client'
import { journey, rewardSeries } from '../workspace/selection'
import { Fields } from '../workspace/Fields'
import { inspect, Metrics, signed } from './Inspector'
import { Replay } from './Replay'
import { Branch } from './Branch'
import type { Props } from '../workspace'

const possible = (mask: readonly boolean[]) => mask.filter(Boolean).length + '/' + mask.length
const why: Record<string, string> = {
  decision: '다음 선택',
  victory: '최종 승리',
  defeat: '최종 패배',
  draw: '최종 무승부',
  initial: '준비',
}
const results = { dawn: '승리', dusk: '패배', draw: '무승부' }

function Draft({ row, maskOnly = false }: { row: DecisionRow; maskOnly?: boolean }) {
  const {
    before,
    event: { hand = [], action, choice, reasons = [] },
  } = row
  const [cell, choose] = useState(action ?? 0)
  if (!before) return <p>선택 전 정보 없음</p>
  const units = before.party.dawn.units
  const mask = before.point.mask
  const labels = ['없음', ...Array.from({ length: 6 }, (_, i) => units[i]?.name ?? '—')]
  const title = (i: number) => cards.get(hand[Math.floor(i / 7)])?.title ?? '빈 카드 칸'
  const info = (i: number) =>
    `${i} · ${title(i)} · ${labels[i % 7]} · ${mask[i] ? '허용' : reasons[i] || '금지'}`
  return (
    <>
      {!maskOnly && (
        <div className="rl-hand">
          {hand.map((id, i) => {
            const card = cards.get(id),
              used = choice?.picks.findIndex((p) => p.card === id) ?? -1
            return (
              <button
                key={i}
                data-picked={used === 0}
                title={card?.detail}
                onClick={() => choose(i * 7)}
              >
                <small>
                  {used === 0 ? (
                    <>
                      <Check /> 모델 선택
                    </>
                  ) : used > 0 ? (
                    '자동 보충'
                  ) : (
                    card?.family
                  )}
                </small>
                <b>{card?.title ?? id}</b>
                <span>{mask.slice(i * 7, i * 7 + 7).filter(Boolean).length}개 허용</span>
              </button>
            )
          })}
        </div>
      )}
      <div className="rl-grid" aria-label="행동별 허용과 금지 사유">
        <span>대상</span>
        {labels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <div className="rl-grid-row" key={i}>
            <span title={title(i * 7)}>{hand[i] ? title(i * 7) : '빈 칸'}</span>
            {mask.slice(i * 7, i * 7 + 7).map((ok, j) => {
              const n = i * 7 + j
              return (
                <button
                  key={n}
                  data-allowed={ok}
                  data-picked={action === n}
                  aria-label={info(n)}
                  onFocus={() => choose(n)}
                  onClick={() => choose(n)}
                  title={info(n)}
                >
                  {n}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      <p className="rl-note">
        <Search />
        {info(cell)}
      </p>
    </>
  )
}

function resultText(row: DecisionRow) {
  const { choice, action } = row.event
  const selected = choice?.picks[0]
  const target = selected?.target
  const name = target !== undefined ? row.before?.party.dawn.units[target]?.name : ''
  return [action, selected && cards.get(selected.card)?.title, name]
    .filter((s) => s !== undefined && s !== '')
    .join(' · ')
}

export function SelectDecision({ view, session }: Props) {
  return (
    <select
      aria-label="직접 결정 선택"
      value={view.selected?.key ?? ''}
      onChange={(e) => {
        const row = view.source?.rows.find((r) => r.key === e.target.value)
        if (row) session.select(view, row)
      }}
    >
      {view.source?.rows.map((r) => (
        <option key={r.key} value={r.key}>
          {r.slot} · {r.event.seed} · #{r.decision}
        </option>
      ))}
    </select>
  )
}

export function Decisions({ view, session }: Props) {
  const { selected, source, run, node } = view
  const rows = source!.rows
  const slots = [...new Set(rows.map((r) => r.slot))]
  const path = selected ? journey(rows, selected) : []
  const position = selected ? path.indexOf(selected) : -1
  const visit = (row?: TimelineRow, follow = false) => {
    if (row) session.select(view, row, follow)
  }
  return (
    <div className="rl-source">
      <h2>
        <Radio /> 학습 슬롯 <span>{slots.length}</span>
      </h2>
      {slots.map((slot) => {
        const slice = rows.filter((r) => r.slot === slot)
        const last = slice.at(-1)!
        return (
          <button
            key={slot}
            className="rl-slot"
            data-testid={'rl-slot-' + slot}
            aria-pressed={selected?.slot === slot}
            onClick={() => visit(run ? last : slice[0], !!run)}
          >
            <strong>{slot}</strong>
            <div>
              {last.generation}세대 · {last.decision}번째
              <small>
                워커 {last.worker ?? '—'} · {slice.length}건
              </small>
            </div>
          </button>
        )
      })}
      <h2>
        <BookOpen /> 스텝 기록 <span>{rows.length}</span>
      </h2>
      <div className="rl-path">
        <button
          aria-label="이전 결정"
          disabled={!path[position - 1]}
          onClick={() => visit(path[position - 1])}
        >
          <ChevronLeft />
        </button>
        <b>
          {selected?.slot} · {selected?.event.seed}
        </b>
        <button
          aria-label="다음 결정"
          disabled={!path[position + 1]}
          onClick={() => visit(path[position + 1])}
        >
          <ChevronRight />
        </button>
        <button
          aria-label="슬롯 최신 추적"
          aria-pressed={node.cursor.follow ?? !!run}
          title="슬롯 최신 추적"
          onClick={() => visit(path.at(-1), true)}
        >
          <Radio />
        </button>
      </div>
      <div className="rl-scroll">
        {rows.map((r, index) => (
          <button
            className="rl-row"
            key={r.key}
            data-rl-index={index}
            title={r.event.action === undefined ? undefined : '행동 ' + r.event.action}
            aria-current={selected?.key === r.key}
            onClick={() => visit(r)}
          >
            <b>{r.slot}</b>
            <code>{r.event.seed}</code>
            <span>#{r.decision}</span>
            <em data-reward={Math.sign(r.event.point.reward)}>{signed(r.event.point.reward)}</em>
          </button>
        ))}
      </div>
      <div className="rl-timeline">
        {path.map((r, i) => (
          <button
            key={r.key}
            title={
              r.generation + '세대 · 결정 ' + r.decision + ' · 보상 ' + signed(r.event.point.reward)
            }
            aria-label={r.slot + ' ' + r.generation + '세대 ' + r.decision + '번째 선택'}
            data-break={i > 0 && r.generation !== path[i - 1].generation}
            aria-current={r === selected}
            data-reward={Math.sign(r.event.point.reward)}
            onClick={() => visit(r)}
          >
            {r.decision}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Rewards({ view }: Props) {
  const rows = view.source!.rows
  const { series, extent } = useMemo(() => rewardSeries(rows), [rows])
  if (!series.length) return <p className="rl-prompt">보상 기록이 없습니다.</p>
  return (
    <div className="rl-rewards" data-testid="rl-rewards">
      <div className="rl-reward-row">
        <strong>슬롯 · 세대</strong>
        <span>결정별 누적 보상</span>
        <b>합계</b>
      </div>
      {series.map(({ sum, points }) => {
        const first = points[0].row
        const coords = points.map(({ total }, i) => [
          8 + 184 * (i / Math.max(1, points.length - 1)),
          20 - (15 * total) / extent,
        ])
        const active = points.some((p) => p.row.key === view.selected?.key)
        return (
          <div
            className="rl-reward-row"
            key={first.key}
            aria-current={active}
            title={first.sessionRef + ' · 시드 ' + first.event.seed}
          >
            <span>
              {first.slot} · {first.generation}세대
            </span>
            <svg
              viewBox="0 0 200 40"
              role="img"
              aria-label={first.slot + ' ' + first.generation + '세대 누적 보상'}
            >
              <path d="M0 20H200" stroke="var(--line)" />
              <polyline
                points={coords.map((p) => p.join(',')).join(' ')}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              {points.map(({ row, total }, i) => (
                <circle
                  key={row.key}
                  cx={coords[i][0]}
                  cy={coords[i][1]}
                  r={row.key === view.selected?.key ? 4.5 : 2.5}
                  fill={row.key === view.selected?.key ? 'var(--mint)' : 'currentColor'}
                >
                  <title>
                    결정 {row.decision} · 보상 {signed(row.event.point.reward)} · 누적 {signed(total)}
                  </title>
                </circle>
              ))}
            </svg>
            <b data-reward={Math.sign(sum)}>{signed(sum)}</b>
          </div>
        )
      })}
    </div>
  )
}

function PinBar({ session, view }: Props) {
  const { node, source, selected } = view
  const side = node.kind === 'rl-hand' ? 0 : node.kind === 'rl-replay' ? 1 : undefined
  const fixed = !!node.cursor.fixed
  return (
    <div className="rl-line rl-pinbar">
      <button
        data-testid={side === undefined ? undefined : 'rl-pin-' + side}
        aria-pressed={fixed}
        onClick={() => session.pin(view, !fixed)}
      >
        <Pin />
        {fixed ? '고정 해제' : '고정'}
      </button>
      <button
        title="최신으로 이동"
        aria-label="최신으로 이동"
        data-testid={side === undefined ? undefined : 'rl-latest-' + side}
        onClick={() => {
          const last = selected && journey(source!.rows, selected).at(-1)
          if (last) session.select(view, last, true)
        }}
      >
        <Radio />
      </button>
    </div>
  )
}

export function Detail({ view, session, report }: Props & { report: SelectionReport }) {
  const { node, selected, source, run } = view
  const { kind } = node
  const detail = useDetail(report, selected)
  const row = detail?.row
  const [painted, ready] = useState('')
  const props = { session, view }
  if (kind === 'rl-trainer')
    return (
      <div className="rl-inspect-body">
        {detail?.error && <p className="rl-warn">{detail.error}</p>}
        <Metrics report={report} run={run} evidence={inspect(report.trainer, row)} />
      </div>
    )
  if (!row)
    return (
      <p className="rl-prompt">
        {detail?.error ?? (selected ? '상세 불러오는 중…' : '결정을 선택하세요.')}
      </p>
    )
  const { event, before } = row
  const { point } = event
  const hand = kind === 'rl-hand'
  if (kind === 'rl-observation') {
    const { input, selection } = inspect(report.trainer, row)
    return (
      <div className="rl-inspect-body">
        <PinBar {...props} />
        <p>정규화 판본 {selection?.normRevision ?? '미기록'}</p>
        {before ? (
          <Fields key={row.key} values={before.point.observation} names={report.fields} model={input} />
        ) : (
          <p>선택 전 정보 없음</p>
        )}
      </div>
    )
  }
  if (kind === 'rl-mask')
    return (
      <div className="rl-panel">
        <PinBar {...props} />
        <Draft maskOnly key={row.key} row={row} />
        <footer>
          직전 {before ? possible(before.point.mask) : '—'} · 다음 결정 {possible(point.mask)}
        </footer>
      </div>
    )
  if (kind === 'rl-fork')
    return (
      <div className="rl-inspect-body">
        <PinBar {...props} />
        <Branch key={row.key} report={report} row={row} cursor={node.cursor} />
      </div>
    )
  const total = journey(source!.rows, row)
    .filter(
      (r) => r.generation === row.generation && r.episode === row.episode && r.decision <= row.decision,
    )
    .reduce((sum, r) => sum + r.event.point.reward, 0)
  return (
    <article
      className="rl-panel"
      data-testid={hand ? 'rl-panel-0' : 'rl-panel-1'}
      data-rl-key={row.key}
      data-rl-slot={row.slot}
      data-rl-painted={hand || painted === row.key ? view.index : undefined}
    >
      <div className="rl-caption">
        <strong>{hand ? before?.round + '라운드 후 · 손패' : resultText(row)}</strong>
        <span>
          {hand
            ? '관측 ' +
              before?.point.observation.length.toLocaleString('ko') +
              ' · 허용 ' +
              (before ? possible(before.point.mask) : '—')
            : '다음 전투 · ' + event.round + '라운드 · 기록 결과 ' + results[event.verdict.outcome]}
        </span>
        <PinBar {...props} />
      </div>
      {hand ? (
        <>
          <p className="rl-roster">
            직전 무리 · {before?.party.dawn.units.map((u) => u.name).join(' · ') || '없음'}
          </p>
          <Draft key={row.key} row={row} />
        </>
      ) : (
        <Replay
          key={row.key}
          row={row}
          onBrowse={() => {
            if (run && !node.cursor.fixed) session.pin(view, true)
          }}
          ready={ready}
          cursor={node.cursor}
        />
      )}
      <footer>
        {hand ? (
          <>
            <span>시드 {event.seed}</span>
            <span>
              {before?.round === 1 ? '준비' : '직전'} {before?.point.ticks}틱
            </span>
            <span>누적 {before?.point.atUs.toLocaleString('ko')} µs</span>
          </>
        ) : (
          <>
            <span>{point.ticks}틱</span>
            <b>보상 {signed(point.reward)}</b>
            <span>합계 {signed(total)}</span>
            <span>
              {why[point.reason] ?? point.reason} {possible(point.mask)}
            </span>
          </>
        )}
      </footer>
      <details className="rl-proof">
        <summary>기록 출처와 전이 결과</summary>
        <p>
          {row.slot} · {row.generation}세대 · 결정 {row.decision - 1} → {row.decision} · 요청{' '}
          {row.request} · {row.sessionRef} · 기록 {row.line}행 · {row.startByte}–{row.endByte} B
        </p>
        <p>
          다음 무리 · {event.party.dawn.units.map((u) => u.name).join(' · ')} / 피해 ·{' '}
          {event.verdict.damage.join(' 대 ')} / 누적 {point.atUs.toLocaleString('ko')} µs
        </p>
      </details>
    </article>
  )
}
