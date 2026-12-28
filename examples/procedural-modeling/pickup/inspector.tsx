import { useRef, useState, type CSSProperties } from 'react'
import { Braces, ChevronDown, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import { type Key, type Values } from './parameters'
import type { SourceSpan } from '../../../packages/engine/src/diagnostics'
import type { Picked } from './live'
import { same, type ProjectEdits as Edits } from './project-edits'

function Origin({ label, span }: { label: string; span?: SourceSpan }) {
  if (!span) return null
  const { source, file, start } = span
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <code>
          {file} · {start.line}:{start.column}
        </code>
        <code>{source.join('.')}</code>
      </dd>
    </>
  )
}

function Control({ name, p, edits }: { name: Key; p: Values; edits: Edits }) {
  const { min, max, label, description, unit, step, initial } = edits.control(name),
    value = p[name]
  const [typed, setTyped] = useState<string>()
  const escaped = useRef(false)
  const id = 'talus-' + name
  const changed = value !== initial
  return (
    <div className="tp-control" data-key={name}>
      <div className="tp-row">
        <label htmlFor={id} title={description}>
          {label}
        </label>
        {changed && (
          <button
            aria-label={label + ' 기본값 복원'}
            title={initial + ' ' + unit + '로 복원'}
            onClick={() => edits.restore(name)}
          >
            <RotateCcw />
          </button>
        )}
        <div className="tp-number" title={min + ' – ' + max + ' ' + unit}>
          <input
            type="number"
            aria-label={label + ' 직접 입력'}
            value={typed ?? value}
            min={min}
            max={max}
            step={step}
            onFocus={(e) => {
              escaped.current = false
              e.currentTarget.select()
            }}
            onChange={(e) => setTyped(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                escaped.current = true
                e.currentTarget.blur()
              }
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => {
              const n = e.currentTarget.valueAsNumber
              if (!escaped.current && Number.isFinite(n) && typed !== undefined)
                edits.number(name, n, e.timeStamp)
              setTyped(undefined)
            }}
          />
          <span>{unit}</span>
        </div>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': (100 * (value - min)) / Math.max(1, max - min) + '%' } as CSSProperties}
        title={description + ' (' + min + '–' + max + ' ' + unit + ')'}
        aria-description={description}
        aria-valuetext={value + ' ' + unit}
        onInput={(e) => edits.input(name, e.currentTarget.valueAsNumber, e.timeStamp)}
        onPointerUp={(e) => edits.finish(e.timeStamp)}
        onKeyUp={(e) => edits.finish(e.timeStamp)}
        onBlur={(e) => edits.finish(e.timeStamp)}
        onPointerCancel={() => edits.cancel()}
      />
    </div>
  )
}

// Small profiles derive from the same dimensions as the editable model. They
// only label the three preset buttons and never supply any geometry to the view.
function Profile({ p }: { p: Values }) {
  const s = 82 / (p.bedLength + p.cabLength + p.hoodLength + 80)
  const nose = 7,
    z = nose + p.hoodLength * s,
    end = z + p.cabLength * s
  const r = p.tire * 0.5 * s,
    h = 32 - p.clearance * s - 2,
    y = h - p.bodyHeight * s
  const roof = y - p.roofRise * s + 1,
    a = z + (y - roof) * Math.tan((p.rake * Math.PI) / 180)
  const wells = [nose + 840 * s, 89 - 870 * s]
  return (
    <svg viewBox="0 0 96 38" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
      <path
        strokeWidth="1.6"
        d={`M${nose} ${h}v${y - h + 3}l${z - nose} -3L${a} ${roof}H${end - 2}L${end} ${y}H89V${h}Z`}
      />
      <path
        d={`M${end + 1} ${y}v${h - y} M${z + 2} ${y}H${end - 3} L${end - 4} ${roof + 2}H${a + 1}Z M${(end + a) / 2} ${roof + 2}V${y}`}
      />
      {wells.map((x) => (
        <g key={x}>
          <circle cx={x} cy={33 - r} r={r + 1.2} stroke="none" fill="var(--tp-preset)" />
          <circle cx={x} cy={33 - r} r={r - 1} strokeWidth="2.4" />
          <circle cx={x} cy={33 - r} r={1.1} fill="currentColor" />
        </g>
      ))}
    </svg>
  )
}

type PanelProps = { edits: Edits; selected?: Picked; editor: boolean; clear: () => void }
export function Inspector({ edits, selected, editor, clear }: PanelProps) {
  const p = edits.current
  const current = selected?.revision === edits.state.revision
  const origin = current ? selected?.location : undefined
  const { order: keys, presets } = edits
  const { controls } = edits.plan
  const groups = Array.from(new Set(keys.map((k) => controls[k].group)))
  return (
    <div className="tp-inspector" aria-label="인스펙터" role="region">
      <div className="tp-heading">
        <SlidersHorizontal />
        {editor ? '인스펙터' : '차량 설정'}{' '}
        <span>{selected ? selected.inputs.length : keys.length}개 치수</span>
      </div>
      <div className="tp-presets" role="group" aria-label="차량 프리셋">
        {presets.map((row) => (
          <button
            key={row.name}
            onClick={() => edits.apply(row.values)}
            aria-pressed={same(p, row.values)}
          >
            <Profile p={row.values} />
            {row.name}
          </button>
        ))}
      </div>
      {selected && (
        <div className="tp-source">
          <div className="tp-row">
            <b>{selected.title}</b>
            <button title="선택 해제" aria-label="선택 해제" onClick={clear}>
              <X />
            </button>
          </div>
          {editor ? (
            <details>
              <summary>
                <Braces />
                {origin?.output?.file ?? origin?.definition?.file ?? edits.state.source.entry}
                <ChevronDown />
              </summary>
              <code>{selected.instance}</code>
              {origin && (
                <dl className="tp-location">
                  <Origin label="출력" span={origin.output} />
                  {!!selected.element?.key.length && (
                    <>
                      <dt>반복 키</dt>
                      <dd>
                        <code>{JSON.stringify(selected.element.key)}</code>
                      </dd>
                    </>
                  )}
                  <Origin label="호출" span={origin.call} />
                  <Origin label="함수" span={origin.definition} />
                </dl>
              )}
              {selected.inputs.map((k) => (
                <div key={k} className="tp-arg">
                  <a href={'#talus-' + k}>{controls[k].label}</a>{' '}
                  <code>{current ? selected.paths[k] : 'values.' + k}</code>
                </div>
              ))}
            </details>
          ) : (
            <span>선택한 부품에 연결된 치수만 표시 중</span>
          )}
        </div>
      )}
      <div className="tp-controls" key={selected?.instance}>
        {groups.map((group) => {
          const list = keys.filter(
            (k) => controls[k].group === group && (!selected || selected.inputs.includes(k)),
          )
          return list.length ? (
            <details key={group} open>
              <summary>
                {group}
                <ChevronDown />
              </summary>
              {list.map((k) => (
                <Control key={k} name={k} edits={edits} p={p} />
              ))}
            </details>
          ) : null
        })}
      </div>
    </div>
  )
}
