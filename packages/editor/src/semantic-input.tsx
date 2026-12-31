import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ArrowLeft, Check, Download, FileUp, Redo2, Undo2 } from 'lucide-react'
import * as input from '../../engine/src/input'
import { inputResponses, type InputResponses } from '../../cli/src/input-responses.js'
import {
  defineTool,
  registerProjectTools,
  ProjectWorkspace,
  projectDesk,
  ProjectCanvas,
} from './project'
import { Button } from './ui/controls'
import { download, readFile } from './host/files'
import { InputDesk, openExample, pretty, type InputOwner } from './model/semantic-input'
import './project.css'
import './semantic-input.css'

const Shared = createContext<InputDesk | null>(null)
function useDesk() {
  const desk = useContext(Shared)!
  useSyncExternalStore(desk.subscribe, desk.snapshot)
  return desk
}
function save(value: unknown, name: string) {
  download(new Blob([pretty(value)], { type: 'application/json' }), name + '.json')
}
function options(desk: InputDesk) {
  return desk.plan.document.contexts.flatMap((context, ci) =>
    context.mappings.map((mapping, mi) => ({
      key: context.id + '.' + mapping.id,
      context,
      mapping,
      ci,
      mi,
    })),
  )
}
function selected(desk: InputDesk) {
  const list = options(desk)
  return list.find((entry) => entry.key === desk.selection) ?? list[0]
}
function Graph() {
  const desk = useDesk()
  const [mode, show] = useState<'graph' | 'plan' | 'devices'>('graph')
  const current = selected(desk)
  const { document, catalog, dependencies, conflicts } = desk.plan
  const [device, filter] = useState('keyboard')
  return (
    <section className="si-panel">
      <div className="si-tabs">
        <button aria-pressed={mode === 'graph'} onClick={() => show('graph')}>
          연결
        </button>
        <button aria-pressed={mode === 'devices'} onClick={() => show('devices')}>
          장치
        </button>
        <button aria-pressed={mode === 'plan'} onClick={() => show('plan')}>
          실행 계획 · 충돌 {conflicts.length}
        </button>
      </div>
      {mode === 'devices' ? (
        <>
          <label>
            장치 명세
            <select aria-label="장치 명세" value={device} onChange={(e) => filter(e.target.value)}>
              {[...new Set(Object.keys(catalog).map((channel) => channel.split('.')[0]))].map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          {desk.owner?.devices ? (
            desk.owner
              .devices()
              .filter((entry) => entry.kind === device)
              .map((instance) => (
                <div key={instance.id} className="si-row">
                  <code>{instance.id}</code>
                  <span>
                    {instance.connected ? '연결됨' : '연결 끊김'} · {instance.assigned ?? '미할당'}
                  </span>
                </div>
              ))
          ) : (
            <small>등록 명세 · 실제 기기 연결 정보 없음</small>
          )}
          {Object.entries(catalog)
            .filter(([key]) => key.startsWith(device + '.'))
            .map(([key, value]) => (
              <div className="si-row" key={key}>
                <code>{key}</code>
                <span>
                  {value.type} {value.unit} · {value.direction ?? 'input'}
                </span>
              </div>
            ))}
        </>
      ) : mode === 'plan' ? (
        <pre>
          {pretty({
            dependencies,
            conflicts,
            routes: Object.fromEntries(
              Object.entries(desk.plan.routes).map(([channel, rules]) => [
                channel,
                rules.map((rule) => rule.key),
              ]),
            ),
          })}
        </pre>
      ) : (
        <>
          {document.contexts.map((c) => (
            <div key={c.id}>
              <div className="si-row">
                <strong>{c.id}</strong>
                <span>
                  우선순위 {c.priority} ·{' '}
                  {desk.session.contexts()[c.id] === true
                    ? '활성'
                    : desk.session.contexts()[c.id] === false
                      ? '비활성'
                      : '판정 대기'}
                </span>
              </div>
              {options(desk)
                .filter((r) => r.context.id === c.id)
                .map((row) => (
                  <button
                    className="si-link"
                    aria-label={row.key}
                    key={row.key}
                    aria-pressed={row.key === current?.key}
                    onClick={() => {
                      desk.selection = row.key
                      desk.publish()
                    }}
                  >
                    <span>{row.mapping.from}</span>
                    <i />
                    <em>{row.mapping.trigger?.op ?? 'value'}</em>
                    <i />
                    <b>{row.mapping.to}</b>
                  </button>
                ))}
            </div>
          ))}
          <hr />
          <div className="si-row">
            <strong>실시간 Action</strong>
            <span>판본 {desk.session.revision}</span>
          </div>
          {desk.session.plan.document.actions.map((action) => (
            <div className="si-row" key={action.id}>
              <code>
                {action.id} · {action.type}
              </code>
              <output aria-label={action.id}>
                {JSON.stringify(desk.session.state(action.id)?.value ?? null)}
              </output>
            </div>
          ))}
        </>
      )}
    </section>
  )
}

function ActionEditor() {
  const desk = useDesk()
  const [id, select] = useState(() => selected(desk)?.mapping.to)
  const { actions, contexts } = desk.plan.document
  const action = actions.find((item) => item.id === id) ?? actions[0]
  const refs = contexts.flatMap((context) =>
    context.mappings
      .filter((mapping) => mapping.to === action?.id)
      .map((mapping) => context.id + '.' + mapping.id),
  )
  const shape = input.schema.shape.actions.element.shape
  function update(change: (item: input.Action) => void) {
    if (!action) return
    desk.patch((doc) => {
      const next = doc.actions.find((item) => item.id === action.id)!
      change(next)
      if (next.id !== action.id) {
        for (const context of doc.contexts)
          for (const mapping of context.mappings) if (mapping.to === action.id) mapping.to = next.id
      }
    })
  }
  return (
    <div className="si-fields">
      <div className="si-tabs">
        <select
          aria-label="편집할 Action"
          value={action?.id ?? ''}
          onChange={(e) => select(e.target.value)}
        >
          {actions.map((item) => (
            <option key={item.id}>{item.id}</option>
          ))}
        </select>
        <button
          onClick={() => {
            let n = 1
            while (actions.some((a) => a.id === 'Action' + n)) n++
            const name = 'Action' + n
            desk.patch((doc) => doc.actions.push({ id: name, type: 'boolean' }))
            if (!desk.fault) select(name)
          }}
        >
          Action 추가
        </button>
        <button
          disabled={!action || refs.length > 0}
          onClick={() => {
            desk.patch((doc) => {
              doc.actions = doc.actions.filter((item) => item.id !== action?.id)
            })
          }}
        >
          삭제
        </button>
      </div>
      {action && (
        <>
          <label>
            이름
            <input
              key={action.id}
              aria-label="Action 이름"
              defaultValue={action.id}
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (name === action.id) return
                update((item) => {
                  item.id = name
                })
                if (desk.fault) e.target.value = action.id
                else select(name)
              }}
            />
          </label>
          <label>
            값 형식
            <select
              value={action.type}
              onChange={(e) =>
                update((item) => {
                  item.type = shape.type.parse(e.target.value)
                  delete item.aggregate
                })
              }
            >
              {shape.type.options.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            집계
            <select
              value={action.aggregate ?? ''}
              onChange={(e) =>
                update((item) => {
                  if (e.target.value) item.aggregate = shape.aggregate.parse(e.target.value)
                  else delete item.aggregate
                })
              }
            >
              <option value="">기본값</option>
              {shape.aggregate.unwrap().options.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <small>{refs.join(', ') || '연결된 매핑이 없습니다.'}</small>
        </>
      )}
    </div>
  )
}

function ProfileEditor() {
  const desk = useDesk()
  const upload = useRef<HTMLInputElement>(null)
  const profile = desk.profile()
  return (
    <>
      <small>처음 연 선언을 기준으로 채널, 감도, 데드존, 곡선, 반전과 토글 설정만 저장합니다.</small>
      <div className="si-tabs">
        <button onClick={() => upload.current?.click()}>프로필 열기</button>
        <input
          hidden
          ref={upload}
          type="file"
          accept=".json,.yaml,.yml"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            try {
              desk.loadProfile((await readFile(file)).text)
            } catch {
              desk.run(() => {
                throw Error('profile')
              })
            }
          }}
        />
        <button onClick={() => save(profile, 'profile')}>개인 설정 저장</button>
        <button onClick={() => desk.loadProfile(pretty({ ...profile, overrides: {} }))}>초기화</button>
      </div>
      <pre>{pretty(profile)}</pre>
    </>
  )
}
function Binding() {
  const desk = useDesk()
  const [page, show] = useState<'mapping' | 'action' | 'source' | 'profile'>('mapping')
  const current = selected(desk)
  const { catalog, document } = desk.plan
  const update = (fn: (m: input.Mapping, c: input.Context) => void) => {
    if (current)
      desk.patch((doc) => {
        const c = doc.contexts[current.ci]!
        fn(c.mappings[current.mi]!, c)
      })
  }
  const m = current?.mapping
  const duration = m?.trigger && 'us' in m.trigger ? m.trigger.us / 1000 : 200
  return (
    <section className="si-panel">
      <div className="si-tabs">
        <button aria-pressed={page === 'mapping'} onClick={() => show('mapping')}>
          매핑
        </button>
        <button aria-pressed={page === 'action'} onClick={() => show('action')}>
          Action
        </button>
        <button aria-pressed={page === 'profile'} onClick={() => show('profile')}>
          프로필
        </button>
        <button aria-pressed={page === 'source'} onClick={() => show('source')}>
          선언 IR
        </button>
        <span>{desk.preview ? '미리보기' : desk.dirty ? '편집 중' : '적용됨'}</span>
      </div>
      {page === 'action' ? (
        <ActionEditor />
      ) : page === 'profile' ? (
        <ProfileEditor />
      ) : page === 'source' ? (
        <textarea
          aria-label="입력 선언"
          value={desk.text}
          spellCheck={false}
          onChange={(e) => desk.draft(e.target.value)}
        />
      ) : m && current ? (
        <div className="si-fields" key={current.key}>
          <strong>{current.key}</strong>
          <label>
            입력 채널
            <select
              aria-label="입력 채널"
              value={m.from}
              onChange={(e) => update((rule) => (rule.from = e.target.value))}
            >
              {Object.entries(catalog)
                .filter(([, v]) => !v.sensitive && v.direction !== 'output')
                .map(([key]) => (
                  <option key={key}>{key}</option>
                ))}
            </select>
          </label>
          <label>
            Action
            <select value={m.to} onChange={(e) => update((rule) => (rule.to = e.target.value))}>
              {document.actions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id} · {a.type}
                </option>
              ))}
            </select>
          </label>
          <label>
            활성 조건
            <input
              key={JSON.stringify(current.context.active)}
              defaultValue={JSON.stringify(current.context.active)}
              onBlur={(e) =>
                desk.run(() => {
                  const active = JSON.parse(e.target.value)
                  update((_, c) => (c.active = active))
                })
              }
            />
          </label>
          <label>
            우선순위
            <input
              type="number"
              value={current.context.priority}
              onChange={(e) => update((_, c) => (c.priority = Number(e.target.value)))}
            />
          </label>
          {catalog[m.from]?.type === 'boolean' ? (
            <>
              <label>
                발동 조건
                <select
                  value={m.trigger?.op ?? 'value'}
                  onChange={(e) =>
                    update((rule) => {
                      const op = e.target.value
                      if (op === 'value') delete rule.trigger
                      else if (op === 'pressed' || op === 'toggle' || op === 'released')
                        rule.trigger = { op }
                      else if (op === 'tap' || op === 'hold' || op === 'repeat')
                        rule.trigger = { op, us: duration * 1000 }
                    })
                  }
                >
                  {Array.from(
                    new Set(
                      [
                        'value',
                        'pressed',
                        'released',
                        'toggle',
                        'hold',
                        'tap',
                        'repeat',
                        m.trigger?.op,
                      ].filter(Boolean),
                    ),
                  ).map((op) => (
                    <option key={op}>{op}</option>
                  ))}
                </select>
              </label>
              {m.trigger && 'us' in m.trigger && (
                <label>
                  시한 (ms)
                  <input
                    type="number"
                    min={1}
                    value={duration}
                    onChange={(e) =>
                      update((rule) => {
                        if (rule.trigger && 'us' in rule.trigger)
                          rule.trigger.us = Number(e.target.value) * 1000
                      })
                    }
                  />
                </label>
              )}
            </>
          ) : (
            <>
              <label>
                감도
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  value={m.transform?.scale ?? 1}
                  onChange={(e) =>
                    update(
                      (rule) => (rule.transform = { ...rule.transform, scale: Number(e.target.value) }),
                    )
                  }
                />
              </label>
              <label>
                데드존
                <input
                  type="number"
                  step={0.05}
                  min={0}
                  max={0.99}
                  value={m.transform?.deadZone ?? 0}
                  onChange={(e) =>
                    update(
                      (rule) =>
                        (rule.transform = { ...rule.transform, deadZone: Number(e.target.value) }),
                    )
                  }
                />
              </label>
              <label>
                축 반전
                <input
                  type="checkbox"
                  checked={m.transform?.invert ?? false}
                  onChange={(e) =>
                    update((rule) => (rule.transform = { ...rule.transform, invert: e.target.checked }))
                  }
                />
              </label>
            </>
          )}
          <div className="si-row">
            <small>
              {catalog[m.from]?.type} · {catalog[m.from]?.unit ?? '단위 없음'}
            </small>
            <button onClick={() => desk.draft(pretty(desk.defaults))}>초기 설정 불러오기</button>
          </div>
        </div>
      ) : (
        <button onClick={() => show('source')}>선언에서 매핑 추가</button>
      )}
      <div className="si-tabs">
        <button disabled={!desk.dirty} onClick={() => desk.cancel()}>
          수정 취소
        </button>
        <button onClick={() => desk.inspect()}>미리보기</button>
        <button className="si-primary" disabled={!desk.dirty} onClick={() => desk.commit('edit')}>
          <Check size={14} /> 변경 적용
        </button>
      </div>
    </section>
  )
}
function Virtual() {
  const desk = useDesk()
  const [value, change] = useState('[0.8, 0]')
  const [pause, delay] = useState(200)
  const current = selected(desk)
  const channel = current?.mapping.from
  const send = (value: unknown) => {
    if (channel) desk.step(1, { channel, value })
  }
  const next = desk.session.diagnostics().nextDue
  return (
    <section className="si-panel">
      <div className="si-row">
        <strong>{channel}</strong>
        <span>{Math.max(desk.session.throughUs, 0) / 1000} ms</span>
      </div>
      {desk.dirty ? (
        <p>변경을 적용하거나 취소한 뒤 시험하세요.</p>
      ) : (
        channel && (
          <div className="si-tabs">
            {desk.plan.catalog[channel]?.type === 'boolean' ? (
              <>
                <button className="si-primary" onClick={() => send(true)}>
                  누르기
                </button>
                <button onClick={() => send(false)}>놓기</button>
              </>
            ) : (
              <>
                <input aria-label="가상 표본" value={value} onChange={(e) => change(e.target.value)} />
                <button onClick={() => desk.run(() => send(JSON.parse(value)))}>표본 보내기</button>
              </>
            )}
          </div>
        )
      )}
      <div className="si-tabs">
        {!desk.owner && (
          <>
            <input
              aria-label="추가할 시간"
              type="number"
              min={0}
              value={pause}
              onChange={(e) => delay(+e.target.value)}
            />{' '}
            ms
            <button onClick={() => desk.step(pause)}>시간 진행</button>
          </>
        )}
        {desk.owner && <small>연결된 세션의 시계를 따릅니다.</small>}
        {next != null && <span>시한 {next / 1000} ms</span>}
      </div>
    </section>
  )
}
function GameResponse({ event, read }: { event: input.Trace; read: InputResponses }) {
  const { session } = useDesk()
  const [response, setResponse] = useState('')
  useEffect(() => {
    // Gameplay may commit after the input cut. Only watch the selected live event.
    const refresh = () => {
      const matches = inputResponses(session, [event], read)
      setResponse(matches.length ? pretty(matches) : '')
    }
    refresh()
    const watch = setInterval(refresh, 100)
    return () => clearInterval(watch)
  }, [session, event, read])
  return response ? (
    <>
      <small>게임 응답</small>
      <pre aria-label="게임 응답">{response}</pre>
    </>
  ) : (
    <small>연결된 게임 응답이 없습니다.</small>
  )
}
function History() {
  const desk = useDesk()
  const [page, show] = useState<'events' | 'trace' | 'metrics' | 'recording'>('events')
  const [speed, setSpeed] = useState(1)
  const [seek, setSeek] = useState('')
  const [kind, setKind] = useState<'raw' | 'semantic'>('raw')
  const replay = desk.replayed
  const [visible, reveal] = useState(0)
  const [finish, skip] = useState(false)
  // Pace only the presentation. The evaluator has already validated all original timestamps.
  useEffect(() => {
    if (!replay?.length || finish) return
    const origin = replay[0]!.atUs
    const start = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    let index = 0
    const advance = () => {
      const until = origin + (performance.now() - start) * 1000 * speed
      while (index < replay.length && replay[index]!.atUs <= until) index++
      reveal(index)
      if (index < replay.length)
        timer = setTimeout(
          advance,
          Math.min(2_000_000_000, Math.ceil((replay[index]!.atUs - until) / (1000 * speed))),
        )
    }
    advance()
    return () => clearTimeout(timer)
  }, [replay, speed, finish])
  const events = replay ? (finish ? replay : replay.slice(0, visible)) : desk.events
  const [focused, pick] = useState<input.ActionEvent>()
  const selected = focused && events.includes(focused) ? focused : undefined
  const trace = page === 'trace' && !replay ? desk.session.trace() : undefined
  const action =
    selected &&
    trace?.find(
      (entry) =>
        entry.kind === 'action' &&
        entry.sequence === selected.sequence &&
        entry.cut === selected.cut &&
        entry.revision === selected.revision,
    )
  const metrics = page === 'metrics' ? input.telemetry(desk.session) : undefined
  return (
    <section className="si-panel">
      <div className="si-tabs">
        <button aria-pressed={page === 'events'} onClick={() => show('events')}>
          시간순 사건
        </button>
        <button aria-pressed={page === 'trace'} onClick={() => show('trace')}>
          원인
        </button>
        <button aria-pressed={page === 'metrics'} onClick={() => show('metrics')}>
          성능
        </button>
        <button aria-pressed={page === 'recording'} onClick={() => show('recording')}>
          기록
        </button>
      </div>
      {page === 'events' ? (
        <>
          {!events.length && (
            <p>{replay ? '이 구간에 사건이 없습니다.' : '연결을 고르고 가상 입력을 보내세요.'}</p>
          )}
          {desk.replayed && (
            <div className="si-tabs">
              <small>
                {speed}× · {events.length} / {desk.replayed.length}
              </small>
              {events.length < desk.replayed.length && (
                <button onClick={() => skip(true)}>끝으로</button>
              )}
              <button
                onClick={() => {
                  desk.replayed = undefined
                  desk.publish()
                }}
              >
                실시간으로 돌아가기
              </button>
            </div>
          )}
          {events
            .slice(-64)
            .toReversed()
            .map((event) => (
              <button
                className="si-event"
                key={event.sequence}
                onClick={() => {
                  pick(event)
                  show('trace')
                }}
              >
                <code>{event.atUs / 1000} ms</code>
                <b>{event.actionId}</b>
                <span data-phase={event.phase}>{event.phase}</span>
                <small>#{event.sequence}</small>
              </button>
            ))}
        </>
      ) : page === 'trace' ? (
        <>
          {selected && <pre aria-label="입력 사건">{pretty(selected)}</pre>}
          {action && desk.owner?.responses && (
            <GameResponse key={action.sequence} event={action} read={desk.owner.responses} />
          )}
          {trace && <pre aria-label="입력 추적">{pretty(trace.slice(-50).reverse())}</pre>}
          {replay && !selected && <small>재생 사건을 선택하세요.</small>}
        </>
      ) : page === 'metrics' ? (
        <>
          {metrics?.ok ? (
            <>
              <div className="si-tabs">
                <button
                  onClick={() =>
                    download(new Blob([metrics.value.prometheus], { type: 'text/plain' }), 'input.prom')
                  }
                >
                  Prometheus
                </button>
                <button onClick={() => save(metrics.value.otlp, 'input.otlp')}>OTLP JSON</button>
              </div>
              {Object.entries(metrics.value.local).map(([key, value]) => (
                <div className="si-row" key={key}>
                  <code>{key}</code>
                  <b>{value}</b>
                </div>
              ))}
              {metrics.value.missing.map((key) => (
                <small key={key}>{key} · 표본 없음</small>
              ))}
            </>
          ) : (
            <output role="alert">{metrics?.error.code}</output>
          )}
        </>
      ) : (
        <>
          <div className="si-tabs">
            <select
              aria-label="재생 경로"
              value={kind}
              onChange={(e) => setKind(e.target.value === 'semantic' ? 'semantic' : 'raw')}
            >
              <option>raw</option>
              <option>semantic</option>
            </select>
            <select aria-label="배속" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
              {[0.5, 1, 2].map((n) => (
                <option value={n} key={n}>
                  {n}×
                </option>
              ))}
            </select>
            <input
              placeholder="끝까지"
              aria-label="탐색 시각 (ms)"
              type="number"
              min={0}
              value={seek}
              onChange={(e) => setSeek(e.target.value)}
            />{' '}
            ms
          </div>
          <div className="si-tabs">
            <button
              className="si-primary"
              onClick={() => {
                skip(false)
                reveal(0)
                desk.replay(kind, speed, seek === '' ? undefined : Math.round(+seek * 1000))
                if (!desk.fault) show('events')
              }}
            >
              격리 재생
            </button>
            <button onClick={() => save(desk.session.recording(), 'recording')}>기록 저장</button>
          </div>
          <pre>{pretty(desk.session.recording())}</pre>
        </>
      )}
    </section>
  )
}
const tools = registerProjectTools([
  defineTool({ id: 'input-graph', title: '입력 경로', component: Graph, size: [470, 414] }),
  defineTool({ id: 'input-binding', title: '선언 편집', component: Binding, size: [380, 414] }),
  defineTool({ id: 'input-virtual', title: '가상 입력', component: Virtual, size: [380, 232] }),
  defineTool({ id: 'input-history', title: '사건과 원인', component: History, size: [470, 232] }),
])
function workspace() {
  return new ProjectWorkspace(
    tools,
    projectDesk('input-board', tools, [
      { id: 'channels', kind: 'input-graph', position: [0, 0] },
      { id: 'mapping', kind: 'input-binding', position: [488, 0] },
      { id: 'virtual', kind: 'input-virtual', position: [488, 432] },
      { id: 'events', kind: 'input-history', position: [0, 432] },
    ]),
  )
}

export function InputEditor({ session, owner }: { session?: input.Session; owner?: InputOwner }) {
  const desk = useMemo(
    () => (session ? new InputDesk(session, owner ?? {}) : new InputDesk(openExample())),
    [session, owner],
  )
  const [canvas] = useState(workspace)
  const upload = useRef<HTMLInputElement>(null)
  useSyncExternalStore(desk.subscribe, desk.snapshot)
  useEffect(() => {
    if (!session) return () => desk.session.close()
    // The owner drives its own clock. Observing a running project must not advance it.
    let last = -1
    const watch = setInterval(() => {
      const cut = session.diagnostics().cut
      if (last === cut) return
      const result = session.read(desk.events.at(-1)?.sequence ?? 0)
      if (result.ok) desk.events = [...desk.events, ...result.value].slice(-128)
      else desk.fault = result.error.code
      last = cut
      desk.publish()
    }, 100)
    return () => clearInterval(watch)
  }, [desk, session])
  return (
    <Shared.Provider value={desk}>
      <main className="si-editor">
        <ProjectCanvas
          key={JSON.stringify([desk.session.scope, desk.session.generation, desk.session.player])}
          workspace={canvas}
          leading={
            <>
              <a href="./" aria-label="편집기 홈">
                <ArrowLeft size={20} />
              </a>
              <strong>Semantic Input</strong>
              <span>v{desk.session.revision}</span>
            </>
          }
          trailing={
            <>
              <Button
                label="실행 취소"
                icon={Undo2}
                disabled={desk.dirty || desk.base === 1}
                onClick={() => desk.commit('undo')}
              />
              <Button
                label="다시 실행"
                icon={Redo2}
                disabled={desk.dirty}
                onClick={() => desk.commit('redo')}
              />
              <Button label="선언 열기" icon={FileUp} onClick={() => upload.current?.click()} />
              <input
                hidden
                ref={upload}
                type="file"
                accept=".json,.yaml,.yml"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  try {
                    desk.draft((await readFile(file)).text)
                    desk.inspect()
                  } catch {
                    desk.run(() => {
                      throw Error('file')
                    })
                  }
                }}
              />
              <Button
                label="입력 선언 저장"
                icon={Download}
                onClick={() => save(desk.session.plan.document, 'input')}
              />
            </>
          }
        />
        {(desk.fault || desk.note) && (
          <div className="si-notice" role={desk.fault ? 'alert' : 'status'}>
            {desk.fault || desk.note}
          </div>
        )}
      </main>
    </Shared.Provider>
  )
}
