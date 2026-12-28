import { useState } from 'react'
import { Cable, Unlink, ArrowRight } from 'lucide-react'
import { attempt, type EngineIssue } from '../../../engine/src/result'
import type { Editor } from '../model/editor'
import { scopeOf } from '../model/canvases'
import { validateWires, sameInput, type Wire } from '../panels/bindings'
import { Button } from './controls'
import { Failure } from './Failure'
type Endpoint = Wire['to']
const name = (endpoint: Endpoint) => endpoint.tool + '.' + endpoint.port
export function BindingEditor({ editor }: { editor: Editor }) {
  const [selected, select] = useState<Endpoint>()
  const [error, fail] = useState<EngineIssue>()
  const local = scopeOf(editor, editor.activeTab.id)
  const ports = (direction: 'inputs' | 'outputs') =>
    local.objects.flatMap(({ id }) => {
      const panel = editor.definition(id)
      return panel[direction].map((p) => ({
        ref: { tool: id, port: p.id },
        title: panel.title,
        type: p.contract ?? p.type,
        clock: p.clock,
        unit: p.unit,
      }))
    })
  const outputs = ports('outputs'),
    inputs = ports('inputs')
  const edges = editor.notes.bindings ?? []
  const visible = edges.filter((e) =>
    [e.from.tool, e.to.tool].some((id) => local.objects.some((t) => t.id === id)),
  )
  const height = Math.max(1, inputs.length, outputs.length) * 60
  const connect = (to: Endpoint) => {
    if (!selected) return
    const edge = { from: selected, to }
    const check = attempt(
      () => validateWires([...edges, edge], (id) => editor.definition(id)),
      'validation',
      'binding.invalid',
    )
    if (!check.ok) return fail(check.error)
    const result = editor.wire(edge)
    if (result.ok) {
      select(undefined)
      fail(undefined)
    } else fail(result.error)
  }
  const port = (item: (typeof inputs)[number], output: boolean) => {
    const { ref, title, type, unit } = item
    const active = output && !!selected && sameInput(ref, selected)
    return (
      <button
        type="button"
        key={name(ref)}
        title={name(ref) + ' · ' + type + ' · ' + item.clock}
        aria-label={(output ? '출력 ' : '입력 ') + name(ref)}
        aria-pressed={output ? active : undefined}
        disabled={!output && !selected}
        onClick={() => {
          if (output) {
            select(active ? undefined : ref)
            fail(undefined)
          } else connect(ref)
        }}
      >
        <strong>
          {title} · {ref.port}
        </strong>
        <small>
          {ref.tool} · {type} {unit}
        </small>
      </button>
    )
  }
  return (
    <section className="link-editor">
      <p>출력을 고른 뒤 연결할 입력을 선택하세요. 선택이 바뀌면 연결한 패널이 같은 대상을 따라갑니다.</p>
      <div className="wire-columns">
        <strong>출력</strong>
        <ArrowRight />
        <strong>입력</strong>
      </div>
      <div className="wire-columns circuit">
        <div>{outputs.map((item) => port(item, true))}</div>
        <svg
          aria-label="선택 연결선"
          viewBox={'0 0 100 ' + height}
          preserveAspectRatio="none"
          style={{ height }}
        >
          {visible.map(({ from, to }) => {
            const i = outputs.findIndex((p) => sameInput(p.ref, from)),
              j = inputs.findIndex((p) => sameInput(p.ref, to))
            if (i < 0 || j < 0) return null
            const a = i * 60 + 26,
              b = j * 60 + 26
            return (
              <path
                key={name(to)}
                className={selected && sameInput(selected, from) ? 'active' : ''}
                d={'M0 ' + a + ' C55 ' + a + ' 45 ' + b + ' 100 ' + b}
              />
            )
          })}
        </svg>
        <div>{inputs.map((item) => port(item, false))}</div>
      </div>
      {!visible.length && <small>아직 연결이 없습니다.</small>}
      {error && <Failure error={error} />}
      {visible.map((w) => (
        <div className="wire-row" key={name(w.to)}>
          <Cable />
          <code>
            {name(w.from)} → {name(w.to)}
          </code>
          <Button
            label={name(w.to) + ' 연결 해제'}
            icon={Unlink}
            text="해제"
            onClick={() => {
              const result = editor.unwire(w.to)
              fail(result.ok ? undefined : result.error)
            }}
          />
        </div>
      ))}
      <div className="wire-hint">
        <div>
          <b>선택 연결</b>캔버스의 편집 관계에 기록됩니다. 해제하면 패널 자체의 고정 대상 또는 선택
          범위를 사용합니다.
        </div>
        <div>
          <b>설명선</b>배치의 주석으로만 남습니다.
        </div>
        <div>
          <b>게임 규칙</b>규칙 편집기에서 적용하고 월드에 저장합니다. 패널을 닫아도 게임 규칙은 남습니다.
        </div>
      </div>
    </section>
  )
}
