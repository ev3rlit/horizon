import { graphValue } from '@everlight/rendering/material'
import { useEffect, useState } from 'react'
import type { MaterialGraphInput, MaterialGraphCommand } from '@everlight/rendering/material'
import { type MaterialDesk, type Ref, type Call, ref, describe } from './material-desk'
type Props = { desk: MaterialDesk }
const hex = (rgb: number[]) =>
  '#' +
  rgb
    .map((n) =>
      Math.round(255 * Math.min(1, Math.max(0, n)) ** (1 / 2.2))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
const rgb = (s: string) => [1, 3, 5].map((i) => (parseInt(s.slice(i, i + 2), 16) / 255) ** 2.2)
const metres = (s: string) => (/M$/.test(s) ? 'm' : s === 'angle' ? 'rad' : '')
export function Scalar({
  id,
  value,
  min,
  max,
  unit = '',
  integer,
  change,
}: {
  id: string
  value: number
  min?: number
  max?: number
  unit?: string
  integer?: boolean
  change: (n: number) => void
}) {
  const [mult, convert] = useState(1)
  const [text, edit] = useState(String(value))
  useEffect(() => edit(String(Number((value * mult).toPrecision(8)))), [value, mult])
  const low = min ?? Math.min(0, value),
    high = max ?? Math.max(1, value * 2)
  function save() {
    const v = Number(text) / mult
    if (text.trim() && Number.isFinite(v) && v !== value) change(v)
    else edit(String(value * mult))
  }
  return (
    <div className="mt-row">
      {high > low && high - low < 1e6 && (
        <input
          type="range"
          aria-label={id + ' 슬라이더'}
          min={low}
          max={high}
          step={integer ? 1 : 'any'}
          value={value}
          onChange={(e) => change(Number(Number(e.target.value).toPrecision(5)))}
        />
      )}
      <input
        type="number"
        step={integer ? 1 : 'any'}
        aria-label={id}
        value={text}
        onChange={(e) => edit(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      {unit === 'm' ? (
        <select aria-label={id + ' 단위'} value={mult} onChange={(e) => convert(Number(e.target.value))}>
          <option value="1">m</option>
          <option value="100">cm</option>
          <option value="1000">mm</option>
        </select>
      ) : (
        unit && <small>{unit}</small>
      )}
      {id === 'seed' && (
        <button aria-label="다음 시드" onClick={() => change(value + 1 > high ? low : value + 1)}>
          ＋1
        </button>
      )}
    </div>
  )
}
type Stop = [number, number | number[]]
function Ramp({ points, change }: { points: Stop[]; change: (v: unknown) => void }) {
  const color = Array.isArray(points[0]?.[1])
  const set = (i: number, p: Stop) =>
    change(points.map((v, n) => (i === n ? p : v)).sort((a, b) => a[0] - b[0]))
  function insert(x: number, y: number) {
    if (points.some((p) => p[0] === x)) return
    change([...points, [x, color ? [y, y, y] : y]].sort((a, b) => Number(a[0]) - Number(b[0])))
  }
  return (
    <div>
      <svg
        className="mt-ramp"
        viewBox="0 0 200 75"
        preserveAspectRatio="none"
        style={
          color
            ? {
                background:
                  'linear-gradient(to right,' +
                  points.map(([x, c]) => hex(c as number[]) + ' ' + x * 100 + '%').join(',') +
                  ')',
              }
            : {}
        }
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          insert((e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height)
        }}
      >
        {!color && (
          <polyline
            points={points.map(([x, y]) => [200 * x, 75 - Number(y) * 75].join(',')).join(' ')}
            stroke="#83e8c6"
            strokeWidth="2"
            fill="none"
          />
        )}
        {points.map(([x, y], i) => (
          <circle key={i} cx={200 * x} cy={color ? 65 : 75 - Number(y) * 75} r="4" fill="white" />
        ))}
      </svg>
      {points.map(([x, y], i) => (
        <div className="mt-row" key={i}>
          <input
            type="number"
            step=".01"
            aria-label={'위치 ' + i}
            value={x}
            onChange={(e) => set(i, [+e.target.value, y])}
          />
          {Array.isArray(y) ? (
            <input type="color" value={hex(y)} onChange={(e) => set(i, [x, rgb(e.target.value)])} />
          ) : (
            <input type="number" step=".01" value={y} onChange={(e) => set(i, [x, +e.target.value])} />
          )}
          <button disabled={points.length <= 2} onClick={() => change(points.filter((_, n) => n !== i))}>
            삭제
          </button>
        </div>
      ))}
      <small>그래프를 누르면 점이 추가됩니다.</small>
    </div>
  )
}
function Parameter({
  desk,
  call,
  input,
}: {
  desk: MaterialDesk
  call: Call
  input: MaterialGraphInput
}) {
  const { id, unit, schema } = input,
    as = call.options.as,
    value = graphValue(call.options, id) ?? input.default
  const from = ref(value),
    choices = input.connectable ? desk.graph.compatible(as, id) : []
  function change(v: unknown) {
    if (typeof v === 'number') {
      for (const [key, ok] of Object.entries({
        minimum: (n: number) => v >= n,
        maximum: (n: number) => v <= n,
        exclusiveMinimum: (n: number) => v > n,
        exclusiveMaximum: (n: number) => v < n,
      })) {
        const n = schema[key]
        if (typeof n === 'number' && !ok(n)) return desk.error(id + ' · ' + key + ' ' + n)
      }
      if (schema.type === 'integer' && !Number.isInteger(v))
        return desk.error(id + '에 정수를 입력하세요.')
    }
    desk.set(as, id, v)
  }
  const number = (n: unknown) => (typeof n === 'number' ? n : undefined)
  const options = Array.isArray(schema.enum) ? schema.enum : undefined
  const range = ['source', 'target', 'range'].includes(id)
  return (
    <div className="mt-param">
      <div className="mt-row">
        <b>
          {id}
          {input.required && value === undefined ? ' *' : ''}
        </b>
        <small>{describe(input)}</small>
        {input.default !== undefined && !ref(input.default) && (
          <button title="기본값" onClick={() => change(input.default)}>
            ↺
          </button>
        )}
      </div>
      {input.connectable && (
        <div className="mt-row">
          <select
            aria-label={as + ' · ' + id + ' 연결'}
            value={
              from?.ref
                ? choices.findIndex((c) => c.ref === from.ref && (!from.port || c.port === from.port))
                : -1
            }
            onChange={(e) => {
              const v = choices[+e.target.value]
              if (v) desk.connect(as, id, v)
              else desk.apply({ op: 'disconnect', as, input: id })
            }}
          >
            <option value="-1">{from?.ref ? '연결 해제' : '직접 입력 · 연결 선택'}</option>
            {choices.map((c, i) => (
              <option key={i} value={i}>
                {c.ref}.{c.port}
              </option>
            ))}
          </select>
          {from?.ref && <button onClick={() => desk.select(from.ref)}>추적</button>}
        </div>
      )}
      {!from &&
        (options ? (
          <select aria-label={id} value={String(value)} onChange={(e) => change(e.target.value)}>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        ) : typeof value === 'number' ? (
          <Scalar
            id={id}
            integer={schema.type === 'integer'}
            unit={unit ?? metres(id)}
            value={value}
            min={number(schema.minimum) ?? number(schema.exclusiveMinimum)}
            max={number(schema.maximum)}
            change={change}
          />
        ) : typeof value === 'boolean' ? (
          <input
            type="checkbox"
            aria-label={id}
            checked={value}
            onChange={(e) => change(e.target.checked)}
          />
        ) : typeof value === 'string' ? (
          <input
            aria-label={id}
            type={/^#[a-f0-9]{6}$/i.test(value) ? 'color' : 'text'}
            key={value}
            defaultValue={value}
            onBlur={(e) => {
              if (e.target.value !== value) change(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        ) : Array.isArray(value) && ['stops', 'points'].includes(id) ? (
          <Ramp points={value} change={change} />
        ) : Array.isArray(value) && value.length <= 4 && value.every((n) => typeof n === 'number') ? (
          <div>
            {value.length === 3 && (
              <input
                type="color"
                aria-label={id + ' 색상'}
                value={hex(value)}
                onChange={(e) => change(rgb(e.target.value))}
              />
            )}
            {value.map((n, i) => (
              <Scalar
                key={i}
                id={id + ' ' + i}
                value={n}
                unit={metres(id)}
                min={range ? -1 : undefined}
                max={range ? 1 : undefined}
                change={(v) => change(value.map((x, k) => (k === i ? v : x)))}
              />
            ))}
            {value.length === 2 && /offset|center/i.test(id) && (
              <svg
                viewBox="0 0 100 100"
                className="mt-gizmo"
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={(e) => {
                  if (e.buttons) {
                    const r = e.currentTarget.getBoundingClientRect()
                    change([(e.clientX - r.left) / r.width - 0.5, 0.5 - (e.clientY - r.top) / r.height])
                  }
                }}
              >
                <path d="M0 50H100 M50 0V100" stroke="#67717e" />
                <circle cx={50 + 100 * value[0]} cy={50 - 100 * value[1]} r="4" fill="#83e8c6" />
              </svg>
            )}
          </div>
        ) : (
          !input.connectable && (
            <textarea
              key={JSON.stringify(value)?.length}
              defaultValue={JSON.stringify(value)}
              aria-label={id}
              onBlur={(e) => {
                try {
                  change(JSON.parse(e.currentTarget.value))
                } catch {
                  desk.error(id + ' 입력은 JSON이어야 합니다.')
                }
              }}
            />
          )
        ))}
    </div>
  )
}
export function Inspector({ desk }: Props) {
  const c = desk.call,
    entry = c && desk.entry(c.use)
  if (!c || !entry) return <p>캔버스에서 함수를 선택하세요.</p>
  const as = c.options.as
  return (
    <div key={as}>
      <div className="mt-row">
        <input
          defaultValue={as}
          aria-label="함수 호출 이름"
          onBlur={(e) => {
            if (as !== e.target.value) desk.apply({ op: 'rename', as, name: e.target.value })
          }}
        />
        <select
          aria-label="함수 교체"
          value={c.use}
          onChange={(e) => desk.apply({ op: 'replace', as, use: e.target.value })}
        >
          {desk.catalog.map((i) => (
            <option key={i.use} value={i.use}>
              {i.label} · {i.use}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-row mt-call-tools">
        {entry.expandable && (
          <button onClick={() => desk.apply({ op: 'inline', as })}>함수 펼치기</button>
        )}
        <button onClick={() => desk.open('node')}>출력 확인</button>
        <button onClick={() => desk.open('extract')}>함수 추출</button>
        <button title={as + ' 복제'} onClick={() => desk.apply({ op: 'duplicate', as })}>
          복제
        </button>
        <button
          className="mt-remove"
          onClick={() => desk.apply(desk.selected.map((as) => ({ op: 'remove', as })))}
        >
          {desk.selected.length > 1 ? desk.selected.length + '개 삭제' : '삭제'}
        </button>
      </div>
      <p>{entry.description || c.use}</p>
      {entry.inputs.map((input) => (
        <Parameter key={input.id} desk={desk} call={c} input={input} />
      ))}
      <textarea
        placeholder="노드 주석"
        aria-label="노드 주석"
        value={desk.layout.notes[as] ?? ''}
        onChange={(e) => {
          desk.layout.notes[as] = e.target.value
          desk.refresh()
        }}
      />
    </div>
  )
}
export function Layers({ desk, mode }: Props & { mode: string }) {
  const calls = desk.state.calls
  const trace = desk.call && desk.graph.trace(desk.call.options.as)
  const [muted, setMuted] = useState<
    Record<string, { before: ReturnType<MaterialDesk['graph']['save']>; digest: string }>
  >({})
  function bypass(c: Call) {
    const as = c.options.as
    if (muted[as]) {
      if (desk.apply({ op: 'load', source: muted[as].before }, muted[as].digest)) {
        const copy = { ...muted }
        delete copy[as]
        setMuted(copy)
      }
      return
    }
    const source = desk.entry(c.use)?.inputs.find((i) => i.kind === 'surface')
    const from = source && ref(c.options[source.id])
    if (!from) return
    const changes: MaterialGraphCommand[] = []
    for (const call of calls)
      for (const [input, v] of Object.entries(call.options)) {
        const edge = ref(v)
        if (
          edge?.ref === as &&
          (!edge.port || desk.entry(c.use)?.outputs.find((o) => o.id === edge.port)?.kind === 'surface')
        )
          changes.push({ op: 'connect', as: call.options.as, input, from })
      }
    if (desk.state.out?.ref === as)
      changes.push({ op: 'output', as: from.ref, ...(from.port ? { port: from.port } : {}) })
    const before = desk.graph.save()
    if (changes.length && desk.apply(changes))
      setMuted({ ...muted, [as]: { before, digest: desk.state.digest } })
  }
  return (
    <>
      {trace && (
        <div className="mt-card">
          {Object.entries(trace).map(([key, items]) => (
            <p key={key}>
              {key} · {items.join(' → ') || '—'}
            </p>
          ))}
        </div>
      )}
      {calls.map((c, i) => {
        const as = c.options.as,
          entry = desk.entry(c.use),
          sources = Object.values(c.options).map(ref).filter(Boolean) as Ref[]
        return (
          <div className="mt-card" key={as}>
            <div className="mt-row">
              <button
                className={desk.selected.includes(as) ? 'on' : ''}
                onClick={(e) => desk.select(as, e.shiftKey)}
              >
                {as} · {c.use}
              </button>
              {mode === 'stack' && (
                <>
                  <button disabled={!i} onClick={() => desk.apply({ op: 'move', as, index: i - 1 })}>
                    ↑
                  </button>
                  <button
                    disabled={i === calls.length - 1}
                    onClick={() => desk.apply({ op: 'move', as, index: i + 1 })}
                  >
                    ↓
                  </button>
                  {entry?.inputs.some((p) => p.kind === 'surface') && (
                    <button onClick={() => bypass(c)}>{muted[as] ? '복원' : '우회'}</button>
                  )}
                </>
              )}
            </div>
            <div className="mt-row">
              {sources.map((v, i) => (
                <button key={i} onClick={() => desk.select(v.ref)}>
                  ← {v.ref}
                </button>
              ))}
              {entry?.outputs
                .filter((o) => o.kind === 'surface')
                .map((o) => (
                  <button
                    key={o.id}
                    className={desk.state.out?.ref === as ? 'on' : ''}
                    onClick={() => desk.apply({ op: 'output', as, port: o.id })}
                  >
                    최종 출력
                  </button>
                ))}
            </div>
          </div>
        )
      })}
    </>
  )
}
export function Extract({ desk }: Props) {
  const [name, edit] = useState('MySurface'),
    [pins, expose] = useState<
      Record<string, { call: string; input: string; unit: string; min: number; max: number }>
    >({})
  return (
    <>
      <p>함수로 묶을 호출을 선택하세요. 바깥에서 들어오는 연결은 입력 포트가 됩니다.</p>
      {desk.state.calls.map((c) => {
        const as = c.options.as,
          selected = desk.selected.includes(as)
        return (
          <div key={as} className="mt-card">
            <label>
              <input type="checkbox" checked={selected} onChange={() => desk.select(as, true)} />
              {as} · {c.use}
            </label>
            {selected &&
              Object.entries(c.options).map(([input, v]) => {
                if (typeof v !== 'number') return null
                const key = as + '_' + input,
                  chosen = pins[key]
                return (
                  <div key={input}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!chosen}
                        onChange={() => {
                          const next = { ...pins }
                          if (chosen) delete next[key]
                          else
                            next[key] = {
                              call: as,
                              input,
                              unit: metres(input) || 'ratio',
                              min: Math.min(0, v),
                              max: Math.max(1, v * 2),
                            }
                          expose(next)
                        }}
                      />
                      {input} 노출 · {v}
                    </label>
                    {chosen && (
                      <div className="mt-row">
                        {(['min', 'max', 'unit'] as const).map((k) => (
                          <input
                            aria-label={key + ' ' + k}
                            key={k}
                            type={k === 'unit' ? 'text' : 'number'}
                            value={chosen[k]}
                            onChange={(e) =>
                              expose({
                                ...pins,
                                [key]: {
                                  ...chosen,
                                  [k]: k === 'unit' ? e.target.value : +e.target.value,
                                },
                              })
                            }
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
          </div>
        )
      })}
      <input aria-label="새 함수 이름" value={name} onChange={(e) => edit(e.target.value)} />
      <div className="mt-row">
        <button
          onClick={() => {
            for (const as of desk.selected) desk.layout.groups[as] = name
            desk.refresh()
          }}
        >
          그룹 지정
        </button>
        <button
          className="primary"
          onClick={() => {
            if (
              desk.apply({
                op: 'extract',
                calls: desk.selected,
                use: name + '@1',
                as: desk.unique(name),
                inputs: Object.fromEntries(
                  Object.entries(pins).filter(([, v]) => desk.selected.includes(v.call)),
                ),
              })
            )
              expose({})
          }}
        >
          함수 추출
        </button>
        {desk.call && desk.entry(desk.call.use)?.expandable && (
          <button onClick={() => desk.apply({ op: 'inline', as: desk.call!.options.as })}>펼치기</button>
        )}
      </div>
      {desk.state.definitions.map((d) => (
        <details key={d.use}>
          <summary>{d.use} 인터페이스</summary>
          <pre>{JSON.stringify(d, null, 2)}</pre>
        </details>
      ))}
    </>
  )
}
