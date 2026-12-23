import { useState, type ReactNode } from 'react'
import { Activity, Boxes, GitBranch, Globe, Save, Trash2, RotateCcw, ScanSearch } from 'lucide-react'
import type { WorldCommand, WorldFrame, WorldHandle } from '../../../../src/engine/worlds'
import { address, helmets, type Row } from './model'

export type Run = (command: WorldCommand, reveal?: boolean) => Promise<boolean>
const languages = ['ko', 'ja', 'en']
const labels: Record<string, string> = {
  hp: '체력',
  foe: '상대 체력',
  round: '라운드',
  hits: '피격',
  blocks: '방어',
  strikes: '타격',
  equipped: '장착 성공',
  rejected: '장착 거절',
  ownsPlume: helmets[1] + ' 보유',
  ownsWings: helmets[2] + ' 보유',
  ownsHorns: helmets[3] + ' 보유',
  strides: '걸음 수',
  helm: '투구',
  waiting: '대기',
  confirmed: '확정',
}
function Cell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mw-cell">
      <span>{title}</span>
      <code>{children}</code>
    </div>
  )
}

type ManagedDraft = {
  revision: number
  state: 'running' | 'paused'
  hz: string
}

function Managed({ frame, row, run }: { frame: WorldFrame; row: Row; run: Run }) {
  const [draft, setDraft] = useState<ManagedDraft>()
  const [pending, setPending] = useState(false)
  const control = frame.declaration
  const selected = control?.instances[row.handle.id]
  if (
    !control ||
    !selected ||
    selected.generation !== row.handle.generation ||
    (row.status !== 'running' && row.status !== 'paused')
  )
    return null
  const current = draft ?? {
    revision: control.revision,
    state: selected.state,
    hz: String(row.clock.hz),
  }
  const stale = current.revision !== control.revision
  const valid =
    Number.isSafeInteger(Number(current.hz)) &&
    Number(current.hz) >= 1 &&
    Number(current.hz) <= 1_000_000
  const base = '/instances/' + row.handle.id
  return (
    <form
      className="mw-scope mw-desired"
      data-revision={control.revision}
      onSubmit={async (e) => {
        e.preventDefault()
        if (pending || stale || !valid) return
        setPending(true)
        try {
          const accepted = await run({
            op: 'runtime',
            request: {
              verb: 'apply',
              change: {
                baseRevision: current.revision,
                patch: [
                  { op: 'replace', path: base + '/state', value: current.state },
                  { op: 'replace', path: base + '/clock/hz', value: Number(current.hz) },
                ],
              },
            },
          })
          if (accepted) setDraft(undefined)
        } finally {
          setPending(false)
        }
      }}
    >
      <strong>
        실행 선언 <code>r{control.revision}</code>
      </strong>
      <label>
        목표 상태
        <select
          aria-label="목표 상태"
          disabled={pending}
          value={current.state}
          onChange={(e) =>
            setDraft({ ...current, state: e.target.value === 'paused' ? 'paused' : 'running' })
          }
        >
          <option value="running">진행 중</option>
          <option value="paused">일시정지</option>
        </select>
      </label>
      <label>
        초당 틱 수
        <input
          aria-label="초당 틱 수"
          disabled={pending}
          type="number"
          required
          min={1}
          max={1_000_000}
          step={1}
          value={current.hz}
          onChange={(e) => setDraft({ ...current, hz: e.target.value })}
        />
      </label>
      {stale && <p role="status">선언이 변경됐습니다. 최신 값을 불러와 다시 편집하세요.</p>}
      <div className="mw-pair">
        <button
          type="button"
          className="button"
          disabled={!draft || pending}
          onClick={() => setDraft(undefined)}
        >
          최신 값
        </button>
        <button type="submit" className="button" disabled={pending || stale || !valid}>
          선언 적용
        </button>
      </div>
    </form>
  )
}

function Languages({ frame, row, run }: { frame: WorldFrame; row: Row; run: Run }) {
  function field(name: string, items: Row['contexts'], target?: WorldHandle) {
    const language = items.find((cell) => cell.key === 'language')
    if (!language) return null
    const { provider, path, value } = language
    const pinned = provider && provider !== 'runtime'
    const selected = target && !pinned ? 'inherit' : String(value)
    return (
      <div className="mw-scope">
        <label>
          {name}
          <select
            aria-label={name + ' 언어'}
            value={selected}
            onChange={(e) => {
              const code = e.target.value
              void run({
                op: 'context',
                ...(target && { target }),
                changes: [
                  code === 'inherit'
                    ? { kind: 'inherit', key: 'language' }
                    : { kind: 'set', key: 'language', value: code },
                ],
              })
            }}
          >
            {target && <option value="inherit">상속</option>}
            {languages.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        <Cell title="현재 값">{String(value)}</Cell>
        <Cell title="제공자">
          {provider === null ? '기본값' : provider === 'runtime' ? 'runtime' : address(provider)}
        </Cell>
        <code>{path.map((item) => (item === 'runtime' ? item : address(item))).join(' → ')}</code>
      </div>
    )
  }
  return (
    <>
      {field('런타임', frame.contexts)}
      {field('월드', row.contexts, row.handle)}
    </>
  )
}

function Metrics({ row }: { row: Row }) {
  const p = row.profile
  const ms = (n: number) => n.toFixed(4) + ' ms'
  return (
    <>
      <Cell title="미처리 지연">{p.lagUs} µs</Cell>
      <Cell title="버린 시간">{p.discardedUs} µs</Cell>
      <Cell title="대기 입력">{p.queued}</Cell>
      <Cell title="엔티티 / 필드">
        {p.entities} / {p.fields}
      </Cell>
      <Cell title="상태 배열">{p.ownedStateBytes} B</Cell>
      <Cell title="출력 / 오류">
        {p.outputs} / {p.errors}
      </Cell>
      {(
        [
          ['틱', p.ticks],
          ['뷰 그리기', p.frames],
        ] as const
      ).map(([key, s]) => (
        <div key={key} className="mw-scope">
          <strong>
            {key} · 최근 {s.samples}개
          </strong>
          <Cell title="전체 횟수">{s.count}</Cell>
          <Cell title="P50">{ms(s.p50Ms)}</Cell>
          <Cell title="P95">{ms(s.p95Ms)}</Cell>
          <Cell title="P99">{ms(s.p99Ms)}</Cell>
        </div>
      ))}
    </>
  )
}

function Branches({ frame, row, run }: { frame: WorldFrame; row?: Row; run: Run }) {
  const [name, setName] = useState('turn')
  const [child, setChild] = useState('forecast')
  const [move, setMove] = useState('attack')
  if (!row) return null
  const slot = frame.slots.find((s) => s.id === name)
  const target = row.handle
  const replay = { steps: 60, inputs: move ? [{ step: 0, event: move }] : [] }
  return (
    <div className="mw-branches">
      <label>
        저장 슬롯
        <input aria-label="저장 슬롯" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="mw-pair">
        <button
          className="button"
          disabled={!name || row.status === 'failed'}
          onClick={() => run({ op: 'snapshot', target, slot: name })}
        >
          <Save />
          저장
        </button>
        <button
          className="button"
          disabled={!slot || slot.definition !== row.definition}
          onClick={() => run({ op: 'restore', id: target.id, replace: target, source: name })}
        >
          <RotateCcw />
          복원
        </button>
      </div>
      <div className="mw-saved">
        {frame.slots.length === 0 && <p>저장한 시점이 없습니다.</p>}
        {frame.slots.map((s) => (
          <div key={s.id}>
            <button aria-pressed={name === s.id} className="button" onClick={() => setName(s.id)}>
              <code>{s.id}</code>
              {s.definition} · {(s.tick / 1e6).toFixed(3)} s
            </button>
            <button
              className="button"
              aria-label={s.id + ' 삭제'}
              onClick={() => run({ op: 'forget', slot: s.id })}
            >
              <Trash2 />
            </button>
          </div>
        ))}
      </div>
      <label>
        분기 이름
        <input aria-label="분기 이름" value={child} onChange={(e) => setChild(e.target.value)} />
      </label>
      <div className="mw-pair">
        <button
          className="button"
          disabled={!slot || !child}
          onClick={() => run({ op: 'fork', source: name, id: child })}
        >
          <GitBranch />
          분기 생성
        </button>
        <button
          className="button"
          disabled={!slot}
          onClick={() => run({ op: 'diff', before: name, after: target }, true)}
        >
          차이 보기
        </button>
      </div>
      <label>
        재생할 입력
        <select aria-label="재생할 입력" value={move} onChange={(e) => setMove(e.target.value)}>
          <option value="">입력 없음</option>
          <option value="attack">공격</option>
          <option value="defend">방어</option>
        </select>
      </label>
      <button
        className="button"
        disabled={!slot || (!!move && slot.definition !== 'battle')}
        onClick={() => run({ op: 'replay', source: name, replay }, true)}
      >
        저장 시점부터 60틱 재생
      </button>
      {row.mode === 'prediction' && (
        <button className="button" onClick={() => run({ op: 'requests', target }, true)}>
          분기 요청 기록
        </button>
      )}
    </div>
  )
}

const modes = [
  ['상태', Boxes],
  ['언어', Globe],
  ['성능', Activity],
  ['저장과 분기', GitBranch],
] as const
export function Inspector({ frame, row, run }: { frame: WorldFrame; row?: Row; run: Run }) {
  const [mode, setMode] = useState<string>('상태')
  return (
    <div className="mw-inspector" aria-label="월드 검사기">
      <div className="mw-section-title">
        <ScanSearch />
        검사기<code>{row && address(row.handle)}</code>
      </div>
      <div className="mw-tabs">
        {modes.map(([name, Icon]) => (
          <button key={name} aria-pressed={mode === name} onClick={() => setMode(name)}>
            <Icon />
            {name}
          </button>
        ))}
      </div>
      {!row ? (
        <p className="mw-empty">월드를 선택하세요.</p>
      ) : mode !== '저장과 분기' ? (
        <div className="mw-inspect" data-inspector={mode}>
          {mode === '상태' && (
            <>
              <Cell title="정의">{row.definition}</Cell>
              <Cell title="시각">{row.time.toFixed(6)} s</Cell>
              <Cell title="틱">{row.steps}</Cell>
              <Cell title="대기 입력">{row.pending}</Cell>
              <Cell title="다음 예약">{row.next ?? '—'}</Cell>
              <Managed key={address(row.handle)} row={row} frame={frame} run={run} />
              <div className="mw-scope">
                <strong>컴포넌트</strong>
                {Object.entries(row.values).map(([key, v]) => (
                  <Cell title={labels[key.split('.').at(-1)!] ?? key} key={key}>
                    <span data-component={key} title={key}>
                      {v}
                    </span>
                  </Cell>
                ))}
              </div>
              <div className="mw-pair">
                <button
                  className="button"
                  onClick={() => run({ op: 'inspect', target: row.handle }, true)}
                >
                  상태 JSON
                </button>
                <button
                  className="button"
                  onClick={() => run({ op: 'graph', target: row.handle }, true)}
                >
                  실행 그래프
                </button>
              </div>
            </>
          )}
          {mode === '언어' && <Languages row={row} frame={frame} run={run} />}
          {mode === '성능' && <Metrics row={row} />}
        </div>
      ) : null}
      {/* Keep the user's slot and branch names while a replacement address
          is in flight and no committed frame for it has arrived yet. */}
      <div className="mw-inspect" hidden={!row || mode !== '저장과 분기'} data-inspector="저장과 분기">
        <Branches frame={frame} row={row} run={run} />
      </div>
    </div>
  )
}
