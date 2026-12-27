import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Pin,
  Radio,
  Search,
  Sparkles,
} from 'lucide-react'
import { cards } from '../../../../../examples/spellimals/cards'
import type { DecisionRow } from '../records'
import type { Index } from '../../live-world/panels'
import type { Run, TimelineRow, SelectionReport } from '../client'
import {
  latest,
  select,
  sides,
  ordered,
  pin,
  reconcile,
  journey,
  pair,
  type Selection,
} from './selection'
import { Inspector, signed } from './Inspector'
import { Replay } from './Replay'

const possible = (mask: readonly boolean[]) => mask.filter(Boolean).length + '/' + mask.length
const why: Record<string, string> = {
  decision: '다음 선택',
  victory: '최종 승리',
  defeat: '최종 패배',
  draw: '최종 무승부',
  initial: '준비',
}
const results = { dawn: '승리', dusk: '패배', draw: '무승부' }

function Draft({ row }: { row: DecisionRow }) {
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
      <div className="rl-hand">
        {hand.map((id, i) => {
          const card = cards.get(id),
            used = choice?.picks.findIndex((p) => p.card === id) ?? -1
          return (
            <button key={i} data-picked={used === 0} title={card?.detail} onClick={() => choose(i * 7)}>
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

function View({
  row,
  side,
  scope,
  change,
  follow,
  browse,
  ready,
  returns,
}: {
  row: DecisionRow
  side: Index
  scope: Selection
  change: (v: Selection) => void
  follow: () => void
  browse: () => void
  ready: (key: string) => void
  returns: number
}) {
  const before = side === 0,
    locked = scope.modes[side] === 'pinned'
  const { event, before: input } = row,
    { point } = event
  return (
    <article
      className="rl-panel"
      data-testid={'rl-panel-' + side}
      data-rl-key={row.key}
      data-rl-slot={row.slot}
      data-active={scope.active === side}
      onMouseDown={() => change({ ...scope, active: side })}
    >
      <header>
        <button onClick={() => change({ ...scope, active: side })} aria-pressed={scope.active === side}>
          <b>{row.slot}</b> {before ? '선택 직전' : '전투 결과'}
        </button>
        <span>
          {row.generation}세대 · 결정 {row.decision - Number(before)}
        </span>
        <button
          className="rl-icon"
          aria-label={(side ? '오른쪽' : '왼쪽') + ' 화면 고정'}
          data-testid={'rl-pin-' + side}
          aria-pressed={locked}
          onClick={() => change(pin(scope, side))}
        >
          <Pin />
          {locked ? '고정됨' : '고정'}
        </button>
        <button
          className="rl-icon"
          title="최신으로 이동"
          aria-label={(side ? '오른쪽' : '왼쪽') + ' 최신으로 이동'}
          data-testid={'rl-latest-' + side}
          aria-pressed={scope.modes[side] === 'follow'}
          onClick={follow}
        >
          <Radio />
        </button>
      </header>
      <div className="rl-caption">
        <strong>{before ? `${input?.round}라운드 · 손패` : resultText(row)}</strong>
        <span>
          {before
            ? `관측 ${input?.point.observation.length.toLocaleString('ko')} · 허용 ${input ? possible(input.point.mask) : '—'}`
            : `${event.round}라운드 ${results[event.verdict.outcome]}`}
        </span>
      </div>
      {before ? <Draft key={row.key} row={row} /> : <Replay row={row} onBrowse={browse} ready={ready} />}
      <footer>
        {before ? (
          <>
            <span>시드 {event.seed}</span>
            <span>
              {input?.round === 1 ? '준비' : '직전'} {input?.point.ticks}틱
            </span>
            <span>누적 {input?.point.atUs.toLocaleString('ko')} µs</span>
          </>
        ) : (
          <>
            <span>{point.ticks}틱</span>
            <b>보상 {signed(point.reward)}</b>
            <span>합계 {signed(returns)}</span>
            <span>
              {why[point.reason] ?? point.reason} {possible(point.mask)}
            </span>
          </>
        )}
      </footer>
    </article>
  )
}

// Timeline entries never carry observation vectors, battle logs or policy inputs.
// Replace a visible pair atomically and disregard late replies for older selections.
function usePair(report: SelectionReport, left: string, right: string) {
  const [result, set] = useState<{ rows: DecisionRow[]; error?: string }>({ rows: [] })
  const { detail } = report
  useEffect(() => {
    if (!detail) return
    const ctl = new AbortController()
    Promise.all([...new Set([left, right])].map((key) => detail(key, ctl.signal))).then(
      (rows) => {
        if (!ctl.signal.aborted) set({ rows })
      },
      () => {
        if (!ctl.signal.aborted)
          set({ rows: [], error: '결정을 불러올 수 없습니다. 기록 판본을 확인하세요.' })
      },
    )
    return () => ctl.abort()
  }, [detail, left, right, report.issues])
  return detail ? result : { rows: report.rows }
}
function Browser({ report, rows, run }: { report: SelectionReport; rows: TimelineRow[]; run?: Run }) {
  const workspace = useRef<HTMLDivElement>(null)
  const [initial, change] = useState(() => pair(rows[0].key, !!run))
  const [painted, ready] = useState('')
  const state = useMemo(() => reconcile(initial, rows), [initial, rows])
  const details = usePair(report, state.views[0], state.views[1])
  const views = state.views.map((k) => rows.find((r) => r.key === k))
  const full = state.views.map((k) => details.rows.find((r) => r.key === k))
  const active = views[state.active]
  const slotRows = active ? journey(rows, active) : []
  const position = slotRows.findIndex((r) => r === active)
  const slots = Array.from(new Set(rows.map((r) => r.slot)))
  const split = state.views[0] !== state.views[1]
  const blocked = state.modes.every((m) => m === 'pinned')
  function visit(r?: TimelineRow) {
    if (r) change(select(state, r.key))
  }
  function browse() {
    change({
      ...state,
      active: 1,
      modes: sides.map((i) =>
        state.modes[i] === 'follow' ? 'browse' : state.modes[i],
      ) as Selection['modes'],
    })
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input,textarea,select,[contenteditable=true]'))
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        visit(slotRows[position + (e.key === 'ArrowRight' ? 1 : -1)])
      } else if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        workspace.current?.querySelector<HTMLButtonElement>('.rl-transport button')?.click()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <div ref={workspace} className="rl-layout">
      <aside className="rl-source">
        <h2>
          <Radio /> 학습 슬롯 <span>{slots.length}</span>
        </h2>
        {slots.map((slot) => {
          const list = rows.filter((r) => r.slot === slot)
          const last = list.at(-1)!
          const visitSlot = () =>
            change(select(state, (run ? last : list[0]).key, run ? 'follow' : 'browse'))
          return (
            <button
              key={slot}
              className="rl-slot"
              data-testid={'rl-slot-' + slot}
              disabled={blocked}
              aria-pressed={active?.slot === slot}
              onClick={visitSlot}
            >
              <strong>{slot}</strong>
              <div>
                {last.generation}세대 · {last.decision}번째
                <small>
                  워커 {last.worker ?? '—'} · {list.length}건
                </small>
              </div>
            </button>
          )
        })}
        <h2>
          <BookOpen /> 결정 기록 <span>{rows.length}</span>
        </h2>
        <div className="rl-scroll">
          {rows.map((r, index) => (
            <button
              className="rl-row"
              key={r.key}
              data-rl-index={index}
              title={r.event.action === undefined ? undefined : '행동 ' + r.event.action}
              aria-current={active?.key === r.key}
              disabled={blocked}
              onClick={() => visit(r)}
            >
              <b>{r.slot}</b>
              <code>{r.event.seed}</code>
              <span>#{r.decision}</span>
              <em data-reward={Math.sign(r.event.point.reward)}>{signed(r.event.point.reward)}</em>
            </button>
          ))}
        </div>
      </aside>
      <div className="rl-work">
        <div className="rl-path">
          <button
            aria-label="이전 결정"
            onClick={() => visit(slotRows[position - 1])}
            disabled={!slotRows[position - 1] || blocked}
          >
            <ChevronLeft />
          </button>
          <b>
            {active?.slot} · {active?.event.seed}
          </b>
          <button
            aria-label="다음 결정"
            onClick={() => visit(slotRows[position + 1])}
            disabled={!slotRows[position + 1] || blocked}
          >
            <ChevronRight />
          </button>
          <span>
            {split ? '서로 다른 결정 · 비교 중지' : blocked ? '두 화면 고정' : '직전 관측 → 행동 → 결과'}
          </span>
          <button
            onClick={() => active && change(pair(active.key, false))}
            title="고정을 풀고 활성 화면의 전후를 함께 봅니다"
          >
            <Crosshair /> 한 쌍으로 보기
          </button>
        </div>
        <div
          className="rl-pair"
          data-rl-painted={!split && painted === active?.key ? rows.indexOf(active) : undefined}
        >
          {sides.map((side) => {
            const row = full[side]
            if (!row && views[side]) return <p key={side}>{details.error ?? '상세 불러오는 중'}</p>
            if (!row) return <p key={side}>이전 판본 · 해당 결정 없음</p>
            const returns = journey(rows, row)
              .filter(
                (r) =>
                  r.generation === row.generation &&
                  r.episode === row.episode &&
                  r.decision <= row.decision,
              )
              .reduce((sum, r) => sum + r.event.point.reward, 0)
            return (
              <View
                row={row}
                key={side}
                side={side}
                scope={state}
                change={change}
                browse={browse}
                follow={() => change(latest(state, side, rows))}
                returns={returns}
                ready={ready}
              />
            )
          })}
        </div>
        <div className="rl-timeline">
          {slotRows.map((r, i) => (
            <button
              key={r.key}
              title={`${r.generation}세대 · 결정 ${r.decision} · 보상 ${signed(r.event.point.reward)}`}
              aria-label={`${r.slot} ${r.generation}세대 ${r.decision}번째 선택`}
              data-break={i > 0 && r.generation !== slotRows[i - 1].generation}
              aria-current={active === r}
              data-reward={Math.sign(r.event.point.reward)}
              onClick={() => visit(r)}
              disabled={blocked}
            >
              {r.decision}
            </button>
          ))}
        </div>
        <Inspector
          row={full[state.active]}
          run={run}
          report={report}
          selection={JSON.stringify(state)}
        />
      </div>
    </div>
  )
}

export function Decisions({ report, run }: { report: SelectionReport; run?: Run }) {
  const rows = useMemo(
    () => ordered<TimelineRow>(report.timeline ?? report.rows),
    [report.timeline, report.rows],
  )
  if (
    !rows.length &&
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
        <p>{report.task} · 확인한 선언만 표시합니다. 결정 해석과 전투 재생은 지원하지 않습니다.</p>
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
  return rows.length ? (
    <Browser rows={rows} report={report} run={run} />
  ) : (
    <div className="rl-empty">
      <Sparkles />
      <h2>
        {report.status} ·{' '}
        {run && !report.issues.length ? '첫 행동을 기다리고 있습니다.' : '표시할 결정이 없습니다.'}
      </h2>
      <p>
        준비 {report.counts.preparations}건 <ArrowRight /> 행동 {report.counts.steps}건
      </p>
      <Inspector report={report} run={run} />
    </div>
  )
}
