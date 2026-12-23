import { useState } from 'react'
import {
  Boxes,
  GitFork,
  LayoutGrid,
  Play,
  Pause,
  Plus,
  RotateCcw,
  Shield,
  Square,
  StepForward,
  Sword,
  Trash2,
  X,
} from 'lucide-react'
import type { WorldFrame } from '../../../../src/engine/worlds'
import {
  address,
  available,
  equipment,
  helmets,
  statuses,
  titles,
  type Row,
  type Control,
} from './model'
import type { Run } from './Inspector'

export function Registry({
  frame,
  selected,
  select,
  run,
}: {
  frame: WorldFrame
  selected: string
  select: (id: string) => void
  run: Run
}) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState(frame.catalog.definitions[0].id)
  const [seed, setSeed] = useState('71')
  const Toggle = adding ? X : Plus
  return (
    <div className="mw-registry">
      <div className="mw-section-title">
        <Boxes />
        월드 <small>{frame.worlds.length}</small>
        <button
          className="button"
          aria-label="월드 추가"
          aria-expanded={adding}
          title="월드 추가"
          onClick={() => setAdding(!adding)}
        >
          <Toggle />
        </button>
      </div>
      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run({ op: 'create', definition: kind, id: name, seed: Number(seed) }).then((ok) => {
              if (ok) {
                setName('')
                setAdding(false)
              }
            })
          }}
        >
          <label>
            정의
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {frame.catalog.definitions.map((d) => (
                <option key={d.id}>{d.id}</option>
              ))}
            </select>
          </label>
          <label>
            월드 ID
            <input
              required
              aria-label="월드 ID"
              placeholder="trial"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            시드
            <input
              type="number"
              aria-label="월드 시드"
              value={seed}
              min={0}
              max={4294967295}
              required
              onChange={(e) => setSeed(e.target.value)}
            />
          </label>
          <button className="button primary">생성</button>
        </form>
      )}
      <div className="mw-members">
        {frame.worlds.map((w) => {
          const id = address(w.handle),
            Icon =
              w.mode === 'prediction'
                ? GitFork
                : w.definition === 'battle'
                  ? Sword
                  : w.definition === 'menu'
                    ? LayoutGrid
                    : Shield
          return (
            <button key={id} data-member={id} aria-pressed={id === selected} onClick={() => select(id)}>
              <Icon />
              <strong>
                {w.mode === 'prediction' ? '예측 분기' : (titles[w.definition] ?? w.definition)}
              </strong>
              <i title={statuses[w.status]} className={'mw-' + w.status} />
              <code>{id}</code>
              <span>{w.time.toFixed(2)} s</span>
            </button>
          )
        })}
      </div>
      <div className="mw-registry-foot">
        <span>
          예약 <code>{frame.stats.timers}</code>
        </span>
        <span>
          입력 <code>{frame.stats.inputs}</code>
        </span>
        <span>
          뷰 <code>{frame.stats.views}</code>
        </span>
        <span>
          공유 자원 <code>{frame.stats.resources}</code>
        </span>
        <span>
          연결 <code>{frame.connections.length}</code>
        </span>
      </div>
    </div>
  )
}

export function Toolbar({ frame, row, run }: { frame: WorldFrame; row?: Row; run: Run }) {
  const [ticks, setTicks] = useState('1')
  const clock = row?.clock ?? frame.catalog.definitions.find((def) => def.id === row?.definition)?.clock
  const can = (op: Control) => available(row, op, clock?.source === 'manual')
  const command = (op: Control) =>
    row &&
    run(op === 'step' ? { op, target: row.handle, count: Number(ticks) } : { op, target: row.handle })
  const play = row?.status === 'ready' ? 'start' : row?.status === 'running' ? 'pause' : 'resume'
  const label = play === 'pause' ? '일시정지' : play === 'resume' ? '재개' : '시작'
  return (
    <div className="mw-toolbar">
      <div className="mw-target">
        {row ? (
          <>
            <b>{address(row.handle)}</b>
            <span className={'mw-' + row.status}>{statuses[row.status]}</span>
          </>
        ) : (
          '선택 없음'
        )}
      </div>
      <button
        data-control={play}
        className="button primary"
        disabled={!can(play)}
        onClick={() => command(play)}
      >
        {play === 'pause' ? <Pause /> : <Play />}
        {label}
      </button>
      <div className="mw-step">
        <input
          type="number"
          aria-label="진행할 틱 수"
          min="1"
          max="1000000"
          step="1"
          value={ticks}
          onChange={(e) => setTicks(e.target.value)}
        />
        <button
          data-control="step"
          className="button"
          disabled={!can('step') || !ticks}
          onClick={() => command('step')}
        >
          <StepForward />틱 진행
        </button>
      </div>
      <button
        className="button"
        data-control="stop"
        aria-label="월드 종료"
        disabled={!can('stop')}
        title="월드 종료"
        onClick={() => command('stop')}
      >
        <Square />
      </button>
      <button
        className="button"
        data-control="reset"
        aria-label="초기화"
        title="새 세대로 초기화"
        disabled={!can('reset')}
        onClick={() => command('reset')}
      >
        <RotateCcw />
      </button>
      <button
        className="button"
        data-control="dispose"
        aria-label="월드 해제"
        title="선택한 월드 해제"
        disabled={!can('dispose')}
        onClick={() => command('dispose')}
      >
        <Trash2 />
      </button>
    </div>
  )
}

export function Inputs({ frame, row, run }: { frame: WorldFrame; row?: Row; run: Run }) {
  if (!row) return null
  const target = row.handle
  const post = (event: string, value = 1) => run({ op: 'post', target, event, value })
  const disabled = !['running', 'paused', 'ready'].includes(row.status)
  const gear = equipment(frame, row)
  const locked = disabled || gear?.canEdit === false
  return (
    <div className="mw-inputs">
      <span>입력</span>
      {row.definition === 'battle' ? (
        <>
          <button className="button" disabled={disabled} onClick={() => post('attack')}>
            <Sword />
            공격
          </button>
          <button className="button" disabled={disabled} onClick={() => post('defend')}>
            <Shield />
            방어
          </button>
        </>
      ) : row.definition === 'preview' ? (
        <button
          className="button"
          disabled={disabled || gear?.canRequest === false}
          onClick={() => post('confirm')}
        >
          장착 요청
        </button>
      ) : (
        <>
          {[1, 2, 3].map((n) => (
            <button key={n} className="button" disabled={locked} onClick={() => post('choose', n)}>
              {helmets[n]}
            </button>
          ))}
          <button
            className="button"
            disabled={locked || gear?.dirty === false}
            onClick={() => post('cancel')}
          >
            취소
          </button>
        </>
      )}
      <code>
        {row.mode === 'prediction'
          ? '예측 · 수동 진행'
          : gear?.connected === false
            ? '장비 연결 끊김'
            : gear?.waiting
              ? '장착 판정 대기'
              : '대기 ' + row.pending}
      </code>
    </div>
  )
}
