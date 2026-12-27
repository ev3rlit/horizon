import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { address, forWorld } from '../../live-world/observation'
import type { Step } from './types'

const handle = (step: Step) => ({ id: step.slot, generation: step.generation })
const lane = (step: Step) => JSON.stringify([step.sessionRef, step.slot])
const format = (n: number) => (n > 0 ? '+' : '') + Number(n.toPrecision(5))
const pageSize = 2048

type Selection = { steps: Step[]; selected?: Step }

export function ParallelEnvironments({
  steps,
  selected,
  select,
  rooms,
}: Selection & {
  select: (step: Step) => void
  rooms?: { slots: string[]; active?: string; choose: (id: string) => void }
}) {
  // Each lane shows the last committed transition in source order. The detail
  // panel may independently be pinned to an earlier step in that world.
  const { rows, sessions } = useMemo(() => {
    const latest = new Map<string, Step>()
    const sessions = new Map<string, number>()
    for (const step of steps) {
      latest.set(lane(step), step)
      if (!sessions.has(step.sessionRef)) sessions.set(step.sessionRef, sessions.size + 1)
    }
    return { rows: [...latest.values()], sessions }
  }, [steps])
  const [filter, search] = useState('')
  const [limit, show] = useState(40)
  const query = filter.trim().toLowerCase()
  const visible = rows.filter((s) => s.slot.toLowerCase().includes(query))
  if (rooms)
    return (
      <div className="rl-environments" data-testid="rl-environments">
        <div className="rl-env-line">
          <strong>환경 {rooms.slots.length}개</strong>
          <span>최근 확정 스텝 · 보상</span>
        </div>
        {rooms.slots.map((slot) => {
          const latest = rows.find((s) => s.slot === slot)
          return (
            <button
              key={slot}
              data-slot={slot}
              data-rl-key={latest?.key}
              aria-pressed={rooms.active === slot}
              onClick={() => rooms.choose(slot)}
            >
              <strong>{slot}</strong>
              {latest ? (
                <>
                  <code data-reward={Math.sign(latest.reward)}>{format(latest.reward)}</code>
                  <span>
                    에피소드 {latest.episode} · 스텝 {latest.decision}
                  </span>
                  {latest.terminal && <small>종료</small>}
                </>
              ) : (
                <>
                  <code>—</code>
                  <span>첫 결과 대기 중</span>
                </>
              )}
            </button>
          )
        })}
      </div>
    )
  return (
    <div className="rl-environments" data-testid="rl-environments">
      <div className="rl-env-line">
        <strong>환경 {rows.length}개</strong>
        <span>최근 스텝 · 보상</span>
      </div>
      {(rows.length > 8 || filter) && (
        <input
          type="search"
          aria-label="환경 검색"
          placeholder="환경 ID 검색"
          value={filter}
          onChange={(event) => {
            search(event.target.value)
            show(40)
          }}
        />
      )}
      {visible.length === 0 && (
        <p>{rows.length ? '일치하는 환경이 없습니다.' : '기록된 스텝이 없습니다.'}</p>
      )}
      {visible.slice(0, limit).map((step) => (
        <button
          key={lane(step)}
          data-slot={step.slot}
          data-rl-key={step.key}
          aria-pressed={
            !!selected &&
            selected.sessionRef === step.sessionRef &&
            address(handle(step)) === address(handle(selected))
          }
          title={step.sessionRef + ' · ' + address(handle(step))}
          onClick={() => select(step)}
        >
          <strong>
            {sessions.size > 1 && '세션 ' + sessions.get(step.sessionRef) + ' · '}
            {step.slot}
          </strong>
          <code data-reward={Math.sign(step.reward)}>{format(step.reward)}</code>
          <span>
            에피소드 {step.episode} · 스텝 {step.decision}
            {step.worker !== undefined && ' · 워커 ' + step.worker}
          </span>
          {step.terminal && <small>종료</small>}
        </button>
      ))}
      {visible.length > limit && (
        <button onClick={() => show(limit + 40)}>더 보기 · {visible.length - limit}개 남음</button>
      )}
    </div>
  )
}

// Group equal intensities into a bounded number of SVG paths. A wide observation
// vector need not create a separate DOM element per feature.
function grid(values: number[]) {
  const columns = Math.min(values.length, Math.ceil(Math.sqrt(values.length * 4)))
  const rows = Math.ceil(values.length / columns)
  const peak = values.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  const paths = new Map<number, string>()
  values.forEach((value, i) => {
    const level = value === 0 ? 0 : Math.sign(value) * Math.ceil((Math.abs(value) / peak) * 8)
    const cell = 'M' + (i % columns) + ' ' + Math.floor(i / columns) + 'h.92v.91h-.92Z'
    paths.set(level, (paths.get(level) ?? '') + cell)
  })
  return { columns, rows, peak, paths }
}

function Observation({ values, fields }: { values: number[]; fields: string[] }) {
  const [cursor, point] = useState(0)
  const index = Math.min(cursor, values.length - 1)
  const start = Math.floor(index / pageSize) * pageSize
  const end = Math.min(start + pageSize, values.length)
  const { columns, rows, peak, paths } = useMemo(
    () => grid(values.slice(start, end)),
    [values, start, end],
  )
  return (
    <div className="rl-env-observation">
      <div className="rl-env-line">
        <strong>행동 전 관측 · {values.length}개</strong>
        {values.length > pageSize && (
          <>
            <button
              aria-label="이전 관측 구간"
              disabled={!start}
              onClick={() => point(start - pageSize)}
            >
              <ChevronLeft />
            </button>
            <span>
              {start}–{end - 1}
            </span>
            <button
              aria-label="다음 관측 구간"
              disabled={end === values.length}
              onClick={() => point(end)}
            >
              <ChevronRight />
            </button>
          </>
        )}
        <span>
          {peak > 0 && <code data-reward="-1">{format(-peak)}　</code>}0
          {peak > 0 && <code data-reward="1">　{format(peak)}</code>}
        </span>
      </div>
      <svg
        role="img"
        aria-label="필드 순서에 따른 관측값"
        data-testid="rl-observation-map"
        viewBox={'0 0 ' + columns + ' ' + rows}
        preserveAspectRatio="none"
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const x = Math.floor(((event.clientX - rect.left) * columns) / rect.width)
          const y = Math.floor(((event.clientY - rect.top) * rows) / rect.height)
          const cell = start + y * columns + x
          if (x >= 0 && x < columns && y >= 0 && cell < end) point(cell)
        }}
      >
        {[...paths].map(([level, d]) => (
          <path
            key={level}
            d={d}
            fill={level === 0 ? 'var(--line)' : level < 0 ? 'var(--orange)' : 'var(--mint)'}
            opacity={level === 0 ? 1 : 0.2 + Math.abs(level) / 10}
          />
        ))}
        <rect
          x={(index - start) % columns}
          y={Math.floor((index - start) / columns)}
          width=".92"
          height=".91"
          fill="none"
          stroke="white"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="rl-env-line">
        <input
          type="number"
          aria-label="관측 필드 번호"
          min={0}
          max={values.length - 1}
          value={index}
          onChange={(e) => {
            const next = e.target.valueAsNumber
            if (Number.isInteger(next) && next >= 0 && next < values.length) point(next)
          }}
        />
        <code title={fields[index]}>{fields[index] || '관측값'}</code>
        <code data-reward={Math.sign(values[index])}>{values[index]}</code>
      </div>
    </div>
  )
}

function usePosition({ steps, selected }: Selection) {
  const sessionRef = selected?.sessionRef
  const slot = selected?.slot
  const history = useMemo(
    () => steps.filter((step) => step.sessionRef === sessionRef && step.slot === slot),
    [steps, sessionRef, slot],
  )
  const matches = selected && forWorld(address(handle(selected)), handle)
  const index =
    selected && matches
      ? history.findIndex(
          (step) =>
            step.key === selected.key &&
            matches(step) &&
            step.episode === selected.episode &&
            step.decision === selected.decision,
        )
      : -1
  return { history, index }
}

export function StepNavigation({
  steps,
  selected,
  onSelect,
}: Selection & { onSelect: (step: Step) => void }) {
  const { history, index } = usePosition({ steps, selected })
  if (index < 0 || !selected) return null
  const { episode, decision } = selected
  return (
    <div className="rl-env-line">
      <button aria-label="이전 스텝" disabled={index === 0} onClick={() => onSelect(history[index - 1])}>
        <ChevronLeft />
      </button>
      <input
        type="range"
        min={0}
        max={history.length - 1}
        value={index}
        disabled={history.length === 1}
        aria-label="환경 스텝 탐색"
        aria-valuetext={'에피소드 ' + episode + ' 스텝 ' + decision}
        onChange={(event) => onSelect(history[event.target.valueAsNumber])}
      />
      <button
        aria-label="다음 스텝"
        disabled={index === history.length - 1}
        onClick={() => onSelect(history[index + 1])}
      >
        <ChevronRight />
      </button>
    </div>
  )
}

export function EnvironmentView({
  steps,
  selected,
  fields,
  loading,
  onSelect,
}: Selection & { fields: string[]; loading?: boolean; onSelect?: (step: Step) => void }) {
  // Explicit navigation can cross a reset in this slot. Resolving a pinned
  // frame still requires its exact generation, episode and transition.
  const { index } = usePosition({ steps, selected })
  if (!selected || index < 0) {
    return (
      <p className="rl-env-empty" data-testid="rl-environment">
        {selected ? '선택한 스텝이 현재 기록에 없습니다.' : '관찰할 환경을 선택하세요.'}
      </p>
    )
  }
  const { slot, episode, decision, terminal, reason, reward, observation, agents } = selected
  return (
    <div
      className="rl-environment"
      data-testid="rl-environment"
      data-slot={slot}
      data-rl-key={selected.key}
    >
      <div className="rl-env-line">
        <strong title={selected.sessionRef}>{address(handle(selected))}</strong>
        <span>
          에피소드 {episode} · 스텝 {decision}
        </span>
        {terminal && <span>{reason || '종료'}</span>}
        <strong>
          보상 <code data-reward={Math.sign(reward)}>{format(reward)}</code>
        </strong>
      </div>
      {onSelect && <StepNavigation steps={steps} selected={selected} onSelect={onSelect} />}
      {loading ? (
        <p role="status">관측을 불러오는 중입니다.</p>
      ) : (
        <>
          {observation?.length ? (
            <Observation values={observation} fields={fields} />
          ) : (
            <p>이 스텝에는 관측값이 없습니다.</p>
          )}
          {agents?.map(({ name, action, mask }, i) => (
            <div className="rl-env-line rl-env-agent" key={i}>
              <strong>{name}</strong>
              <span>
                행동 <code>{action ?? '미기록'}</code>
              </span>
              {mask && (
                <details>
                  <summary>
                    허용 {mask.filter(Boolean).length} / {mask.length}
                  </summary>
                  <code>{mask.flatMap((allowed, n) => (allowed ? [n] : [])).join(', ') || '없음'}</code>
                </details>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
