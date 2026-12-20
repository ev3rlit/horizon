import { Check, X, CodeXml, ListFilter, Trash2 } from 'lucide-react'
import { attempt } from '../../../../src/engine/result'
import { planWorld } from '../model/edit'
import { formFromRule, type RuleForm } from '../panels/game'
import { componentValue, resolveForm, ruleValue, type GameForm } from '../panels/forms'
import type { Editor } from '../model/editor'
import { ControlField } from './ControlField'
import { Button } from './controls'
import { Failure } from './Failure'
import { displayValue, linkedGame } from '../panels/controls'
import { columnOf, isNumeric } from '../../../../src/engine/composition/model'
import { descend } from '../../../../src/engine/declarations'

export type GameProps = { editor: Editor; id: string }
export type Options = readonly (string | readonly [string, string])[]
type FieldProps = {
  name: string
  value: string
  set: (x: string) => void
  options?: Options
  number?: boolean
  fixed?: boolean
}
export function Entry({ name, value, set, options, number, fixed }: FieldProps) {
  if (options)
    return (
      <label className="author-field">
        <span>{name}</span>
        <select aria-label={name} value={value} disabled={fixed} onChange={(e) => set(e.target.value)}>
          {!options.some((o) => (typeof o === 'string' ? o : o[0]) === value) && (
            <option value={value}>{value || '선택하세요'}</option>
          )}
          {options.map((item) =>
            typeof item === 'string' ? (
              <option key={item}>{item}</option>
            ) : (
              <option key={item[0]} value={item[0]}>
                {item[1]}
              </option>
            ),
          )}
        </select>
      </label>
    )
  return (
    <ControlField
      row={{ id: 'field', kind: number ? 'number' : 'text', label: name }}
      value={value}
      change={(v) => set(String(v))}
      disabled={fixed}
    />
  )
}
export function JsonInput({
  name,
  text,
  set,
}: {
  name: string
  text: string
  set: (t: string) => void
}) {
  return (
    <label className="author-source">
      {name}
      <textarea
        aria-label={name}
        spellCheck={false}
        value={text}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}
type Component = Extract<GameForm, { kind: 'component' }>
function ComponentFields({
  value: v,
  fields,
  set,
}: {
  value: Component
  fields: string[]
  set: (v: Component) => void
}) {
  const edit = (patch: Partial<Component>) => set({ ...v, ...patch })
  const generated = attempt(() => componentValue(v))
  const choices: Options = [
    ['initial', '초기값'],
    ['derive', '계산식'],
    ['source', 'JSON 원문'],
  ]
  return (
    <>
      <Entry
        name="컴포넌트 ID"
        fixed={!!v.replace || v.mode === 'source'}
        value={v.name}
        set={(name) => edit({ name })}
      />
      <Entry
        name="선언 유형"
        value={v.mode}
        options={choices}
        set={(mode) => {
          if (mode === 'source')
            edit({ mode, source: generated.ok ? JSON.stringify(generated.value, null, 2) : v.source })
          else if (mode === 'initial' || mode === 'derive') edit({ mode })
        }}
      />
      {v.mode === 'source' ? (
        <JsonInput name="컴포넌트 원문" text={v.source} set={(source) => edit({ source })} />
      ) : v.mode === 'initial' ? (
        <>
          <Entry name="초기값" number value={v.initial} set={(initial) => edit({ initial })} />
          <details open={v.min !== '' || v.max !== ''}>
            <summary>값 범위 · 선택</summary>
            <Entry name="최솟값" number value={v.min} set={(min) => edit({ min })} />
            <Entry name="최댓값" number value={v.max} set={(max) => edit({ max })} />
          </details>
        </>
      ) : (
        <>
          <Entry
            name="참조 컴포넌트"
            value={v.field}
            options={fields.filter((f) => f !== v.name)}
            set={(field) => edit({ field })}
          />
          <Entry
            name="계산 연산"
            value={v.operator}
            set={(operator) => edit({ operator: operator as Component['operator'] })}
            options={[
              ['add', '더하기'],
              ['multiply', '곱하기'],
              ['divide', '나누기'],
              ['min', '작은 값'],
              ['max', '큰 값'],
            ]}
          />
          <Entry name="피연산자" number value={v.operand} set={(operand) => edit({ operand })} />
        </>
      )}
    </>
  )
}
type Rule = Extract<GameForm, { kind: 'rule' }>
function RuleFields({
  value: v,
  fields,
  events,
  set,
}: {
  value: Rule
  fields: string[]
  events: string[]
  set: (v: Rule) => void
}) {
  const form = v.form
  const edit = (patch: Partial<RuleForm>) => set({ ...v, form: { ...form, ...patch } })
  const data = attempt(() => ruleValue(v))
  const visual = data.ok ? formFromRule(data.value) : undefined
  if (v.source !== undefined)
    return (
      <>
        <JsonInput name="규칙 원문" text={v.source} set={(source) => set({ ...v, source })} />
        <Button
          icon={ListFilter}
          text="시각 편집"
          label="시각 편집"
          disabled={!visual}
          onClick={() => visual && set({ ...v, source: undefined, form: visual })}
        />
        {!visual && (
          <small>
            원문을 보존하기 위해 한 대상, 한 효과로 표현할 수 있는 규칙만 시각 편집으로 전환합니다.
          </small>
        )}
      </>
    )
  return (
    <>
      <Entry name="규칙 ID" value={form.id} set={(id) => edit({ id })} fixed={!!v.replace} />
      <Entry name="이벤트 이름" value={form.event} set={(event) => edit({ event })} />
      {!!events.length && (
        <div className="author-events">
          {events.map((event) => (
            <button key={event} type="button" onClick={() => edit({ event })}>
              {event}
            </button>
          ))}
        </div>
      )}
      <Entry name="대상 컴포넌트" value={form.field} options={fields} set={(field) => edit({ field })} />
      <Entry
        name="조건"
        value={form.condition}
        options={[
          ['always', '항상'],
          ['above', '초과 >'],
          ['below', '미만 <'],
          ['equals', '같음 ='],
        ]}
        set={(condition) => edit({ condition: condition as RuleForm['condition'] })}
      />
      {form.condition !== 'always' && (
        <Entry name="비교값" number value={form.threshold} set={(threshold) => edit({ threshold })} />
      )}
      <Entry
        name="효과"
        value={form.operation}
        options={[
          ['add', '더하기 +'],
          ['subtract', '빼기 −'],
          ['set', '설정 ='],
        ]}
        set={(operation) => edit({ operation: operation as RuleForm['operation'] })}
      />
      <Entry name="효과 값" number value={form.amount} set={(amount) => edit({ amount })} />
      <Button
        icon={CodeXml}
        label="규칙 원문 편집"
        text="JSON 원문"
        disabled={!data.ok}
        onClick={() => data.ok && set({ ...v, source: JSON.stringify(data.value, null, 2) })}
      />
    </>
  )
}
export const formLabels = {
  initial: '초기값 적용',
  entity: '엔티티 만들기',
  component: '컴포넌트 적용',
  rule: '규칙 적용',
  delete: '삭제 확정',
}
function InitialFields({
  editor,
  form,
  set,
}: {
  editor: Editor
  form: Extract<GameForm, { kind: 'initial' }>
  set: (form: GameForm) => void
}) {
  const { owner, field, template, initial } = form
  const { ref, schema, inputs, definition } = field
  const plan = linkedGame(editor.game)!
  const shared = inputs.filter((path) => path[0] === 'templates')
  const affected = template
    ? plan.ir.entities
        .filter((e) => {
          const site = plan.sourceOf({ ...ref, entity: e.id })?.inputs.at(-1)
          return site?.[0] === 'templates' && site[1] === template
        })
        .map((e) => e.id)
    : [owner]
  const select = (scope: string) => {
    const path = shared.find((p) => p[1] === scope)
    const value = path ? descend(plan.ir, path) : field.initial
    set({
      ...form,
      template: scope || undefined,
      initial: value === undefined ? '' : String(displayValue(value as typeof field.initial)),
    })
  }
  const options =
    schema.type === 'enum'
      ? schema.choices
      : schema.type === 'boolean'
        ? ['true', 'false']
        : schema.type === 'entity'
          ? plan.ir.entities
              .filter((e) =>
                schema.requires.every((name) =>
                  plan.graph.archetypes.some(
                    (a) => a.entities.includes(e.id) && a.components.includes(name),
                  ),
                ),
              )
              .map((e) => e.id)
          : undefined
  return (
    <>
      <strong>{columnOf(ref)}</strong>
      <code>{definition.join('.')}</code>
      {!!shared.length && (
        <Entry
          name="편집 범위"
          value={template ?? ''}
          set={select}
          options={[
            ['', owner + ' · 개별 값'],
            ...shared.map((path) => [String(path[1]), path[1] + ' · 공통값'] as const),
          ]}
        />
      )}
      <small>적용 대상 · {affected.join(', ') || '다른 값으로 재정의됨'}</small>
      {schema.type === 'map' || schema.type === 'array' ? (
        <JsonInput name="초기값" text={initial} set={(initial) => set({ ...form, initial })} />
      ) : (
        <Entry
          name="초기값"
          options={options}
          number={isNumeric(schema)}
          value={initial}
          set={(initial) => set({ ...form, initial })}
        />
      )}
    </>
  )
}
export function GameFields({ editor, id }: GameProps) {
  const draft = editor.forms.get(id)!
  const { form } = draft
  const set = (v: GameForm) => editor.form(id, v)
  const owner = 'owner' in form ? form.owner : undefined
  const target = editor.game.world.simulation?.game.entities.find((e) => e.id === owner)
  const fields = target?.components ?? []
  const writable = fields.filter((c) => c.kind === 'component').map((c) => c.id)
  const events = Array.from(
    new Set((target?.rules ?? []).flatMap((r) => (r.trigger.kind === 'event' ? [r.trigger.name] : []))),
  )
  const command = resolveForm(draft)
  const preview = command.ok ? planWorld(editor.game, [command.value]) : command
  const label = form.kind === 'entity' && form.copy ? '사본 만들기' : formLabels[form.kind]
  return (
    <form
      className="author-form"
      onSubmit={(e) => {
        e.preventDefault()
        void editor.commitForm(id)
      }}
    >
      <div className="caption-row">
        <strong>
          {owner ??
            (form.kind === 'entity'
              ? (form.copy ?? '새 엔티티')
              : form.kind === 'delete'
                ? form.label
                : '')}
        </strong>
        <small>초안 · v{draft.revision}</small>
      </div>
      {form.kind === 'entity' && (
        <Entry name="엔티티 ID" value={form.name} set={(name) => set({ ...form, name })} />
      )}
      {form.kind === 'component' && (
        <ComponentFields value={form} fields={fields.map((f) => f.id)} set={set} />
      )}
      {form.kind === 'initial' && <InitialFields {...{ editor, form, set }} />}
      {form.kind === 'rule' && <RuleFields value={form} fields={writable} events={events} set={set} />}
      {form.kind === 'delete' && (
        <p>{form.label} 선언을 삭제합니다. 적용 후 게임 실행 취소로 복원할 수 있습니다.</p>
      )}
      {preview.ok && command.ok && 'value' in command.value.change && (
        <details>
          <summary>적용할 선언</summary>
          <pre>{JSON.stringify(command.value.change.value, null, 2)}</pre>
        </details>
      )}
      {!preview.ok &&
        (command.ok ||
          form.kind === 'delete' ||
          (form.kind === 'rule' && form.source !== undefined) ||
          (form.kind === 'component' && form.mode === 'source')) && <Failure error={preview.error} />}
      {!command.ok &&
        form.kind !== 'delete' &&
        !(
          (form.kind === 'rule' && form.source !== undefined) ||
          (form.kind === 'component' && form.mode === 'source')
        ) && (
          <small>
            {command.error.path.length
              ? command.error.message
              : 'ID는 영문자로 시작하고 숫자, 밑줄, 하이픈을 사용할 수 있습니다.'}
          </small>
        )}
      <div className="actions">
        <Button icon={X} label="편집 취소" text="취소" onClick={() => editor.discard(id)} />
        <Button
          type="submit"
          className={form.kind === 'delete' ? 'danger' : 'primary'}
          icon={form.kind === 'delete' ? Trash2 : Check}
          label={label}
          text={label}
          disabled={!preview.ok || editor.busy}
        />
      </div>
    </form>
  )
}
