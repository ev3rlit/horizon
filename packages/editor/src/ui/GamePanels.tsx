import { useState } from 'react'
import { Plus, Trash2, Copy } from 'lucide-react'
import type { Entity } from '../../../engine/src/composition/schema'
import { attempt } from '../../../engine/src/result'
import { componentForm, ruleDraft } from '../panels/forms'
import { entityTarget, chooseEntity } from '../panels/game-tools'
import { fieldInfo, linkedGame } from '../panels/controls'
import { columnOf, isNumeric, componentsOf } from '../../../engine/src/composition/model'
import { Button } from './controls'
import { PanelBody } from './PanelBody'
import { Entry, GameFields, type GameProps } from './GameFields'

export function TargetPicker({
  editor,
  id,
  input = 'target',
  name = '대상 엔티티',
  disabled = false,
}: GameProps & { input?: string; name?: string; disabled?: boolean }) {
  const values = editor.propertiesOf(id)
  const target = entityTarget(editor, id, input)
  const wire = editor.notes.bindings?.find((w) => w.to.tool === id && w.to.port === input)
  const entities = editor.game.world.simulation?.game.entities ?? []
  const pinned = String(values[input] ?? '')
  return (
    <div className="author-target">
      {wire ? (
        <div className="caption-row">
          <small>
            {wire.from.tool} · {target ?? '선택 대기'}
          </small>
          <button disabled={disabled} onClick={() => editor.unwire(wire.to)}>
            연결 해제
          </button>
        </div>
      ) : (
        <>
          <Entry
            name={name}
            fixed={disabled}
            value={pinned}
            set={(value) => {
              const next = { ...values }
              if (value) next[input] = value
              else delete next[input]
              editor.configurePanel(id, next)
            }}
            options={[
              ['', '선택 추적' + (target ? ' · ' + target : '')],
              ...entities.map((e) => [e.id, e.id] as const),
            ]}
          />
          {!pinned && (
            <details>
              <summary>
                선택 범위 ·{' '}
                {values.scope === 'workspace'
                  ? '작업 공간'
                  : values.scope === 'tool'
                    ? '이 도구'
                    : '캔버스'}
              </summary>
              <Entry
                name="선택 범위"
                fixed={disabled}
                value={String(values.scope ?? 'canvas')}
                set={(scope) => editor.configurePanel(id, { ...values, scope })}
                options={[
                  ['canvas', '캔버스'],
                  ['workspace', '작업 공간'],
                  ['tool', '이 도구'],
                ]}
              />
              {values.scope === 'tool' && (
                <Entry
                  name="도구 선택"
                  value={target ?? ''}
                  options={entities.map((e) => e.id)}
                  set={(name) => chooseEntity(editor, id, name)}
                />
              )}
            </details>
          )}
        </>
      )}
      {target && !entities.some((e) => e.id === target) && (
        <small role="alert">대상을 찾을 수 없습니다. {target}</small>
      )}
    </div>
  )
}
export function GameHierarchy({ editor, id }: GameProps) {
  const [search, filter] = useState('')
  const props = editor.propertiesOf(id)
  const entities = editor.game.world.simulation?.game.entities ?? []
  const current = entityTarget(editor, id)
  const selection = entities.find((e) => e.id === current)
  const rows = entities.filter((e) => e.id.toLowerCase().includes(search.trim().toLowerCase()))
  const form = editor.forms.get(id)
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          create: (
            <div className="caption-row">
              <strong>엔티티 · {entities.length}</strong>
              <Button
                textOnly
                label="새 엔티티"
                icon={Plus}
                text="새 엔티티"
                disabled={!!form}
                onClick={() => editor.form(id, { kind: 'entity', name: '' })}
              />
            </div>
          ),
          form: form && <GameFields {...{ editor, id }} />,
          search: entities.length > 0 && (
            <input
              type="search"
              value={search}
              onChange={(e) => filter(e.target.value)}
              placeholder="엔티티 찾기"
              aria-label="엔티티 찾기"
              className="line-edit"
            />
          ),
          entities: entities.length ? (
            <div className="game-tree">
              {rows.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  aria-label={e.id + ' 선택'}
                  aria-pressed={e.id === current}
                  disabled={!!form}
                  onClick={() => chooseEntity(editor, id, e.id)}
                >
                  <span>{e.id}</span>
                  <small>
                    {componentsOf(editor.game.world.simulation!.game, e).length} · {e.rules.length}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <p className="author-empty">엔티티가 없습니다.</p>
          ),
          actions: selection && !form && (
            <div className="actions">
              <Button
                textOnly
                icon={Copy}
                text="복제"
                label="엔티티 복제"
                onClick={() =>
                  editor.form(id, { kind: 'entity', name: selection.id + '-copy', copy: selection.id })
                }
              />
              <Button
                textOnly
                icon={Trash2}
                text="삭제"
                label="엔티티 삭제"
                onClick={() =>
                  editor.form(id, {
                    kind: 'delete',
                    label: selection.id,
                    edit: { kind: 'delete-entity', owner: selection.id },
                  })
                }
              />
            </div>
          ),
          scope: (
            <details className="author-origin">
              <summary>선택 범위와 원본</summary>
              <Entry
                name="선택 범위"
                value={String(props.scope ?? 'canvas')}
                set={(scope) => editor.configurePanel(id, { ...props, scope })}
                options={[
                  ['canvas', '캔버스'],
                  ['workspace', '작업 공간'],
                  ['tool', '이 도구'],
                ]}
              />
              <code>simulation.game.entities</code>
            </details>
          ),
        }}
      />
    </div>
  )
}
function ComponentReadings({ editor, id, item }: GameProps & { item: Entity }) {
  const plan = linkedGame(editor.game)
  const typed = plan ? plan.fields(item.id).filter((f) => f.definition[0] === 'types') : []
  const tags = plan
    ? componentsOf(
        plan.ir,
        plan.ir.entities.find((e) => e.id === item.id)!,
      ).filter((c) => c.kind === 'data' && plan.ir.types?.[c.id]?.type === 'tag')
    : []
  return (
    <>
      {!item.components.length && !typed.length && !tags.length && (
        <p className="author-empty">컴포넌트가 없습니다.</p>
      )}
      <div className="author-list">
        {tags.map((tag) => (
          <small key={tag.id}>{tag.id} · 태그</small>
        ))}
        {typed.map((field) => {
          const { ref, schema } = field
          const name = columnOf(ref)
          const computed = isNumeric(schema) && schema.computed !== undefined
          const result = attempt(() =>
            fieldInfo(
              editor.game,
              {
                source: computed ? 'computed' : 'initial',
                component: ref.component,
                path: ref.path,
              },
              item.id,
            ),
          )
          const source = (field.inputs.at(-1) ?? field.definition).join('.')
          return (
            <div key={name} data-path={source}>
              <button
                className="author-item"
                aria-label={name + ' 편집'}
                disabled={computed || !result.ok}
                title={result.ok ? source : result.error.message}
                onClick={() =>
                  result.ok &&
                  editor.form(id, {
                    kind: 'initial',
                    owner: item.id,
                    field,
                    initial: String(result.value.value),
                  })
                }
              >
                <span>
                  {name}
                  <small>{computed ? '계산값 · 읽기 전용' : source}</small>
                </span>
                <output aria-label={name + ' 값'}>{result.ok ? String(result.value.value) : '—'}</output>
              </button>
            </div>
          )
        })}
        {item.components
          .filter((c) => c.kind !== 'data')
          .map((c) => {
            const derived = c.kind === 'derive'
            const result = attempt(() =>
              fieldInfo(
                editor.game,
                { source: derived ? 'computed' : 'initial', component: c.id },
                item.id,
              ),
            )
            return (
              <div key={c.id}>
                <button
                  className="author-item"
                  aria-label={c.id + ' 편집'}
                  title={result.ok ? result.value.path.join('.') : result.error.message}
                  onClick={() => editor.form(id, componentForm(item.id, c))}
                >
                  <span>
                    {c.id}
                    <small>{derived ? '계산값 · 읽기 전용' : '초기값'}</small>
                  </span>
                  <output aria-label={c.id + ' 값'}>{result.ok ? result.value.value : '—'}</output>
                </button>
                <Button
                  icon={Trash2}
                  label={c.id + ' 삭제'}
                  onClick={() =>
                    editor.form(id, {
                      kind: 'delete',
                      label: item.id + '.' + c.id,
                      edit: { kind: 'delete-component', owner: item.id, field: c.id },
                    })
                  }
                />
              </div>
            )
          })}
      </div>
    </>
  )
}
export function ComponentPanel({ editor, id }: GameProps) {
  const target = entityTarget(editor, id)
  const item = editor.game.world.simulation?.game.entities.find((e) => e.id === target)
  const draft = editor.forms.get(id)
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          target: <TargetPicker {...{ editor, id }} disabled={!!draft} />,
          form: draft ? (
            <GameFields {...{ editor, id }} />
          ) : (
            !item && <p className="author-empty">엔티티를 선택하세요.</p>
          ),
          create: !draft && item && (
            <div className="caption-row">
              <strong>{item.id}</strong>
              <Button
                textOnly
                icon={Plus}
                label="컴포넌트 추가"
                text="컴포넌트 추가"
                onClick={() => editor.form(id, componentForm(item.id))}
              />
            </div>
          ),
          fields: !draft && item && <ComponentReadings {...{ editor, id, item }} />,
          relations:
            !draft &&
            item?.relations?.map((r) => (
              <small key={r.id + '.' + r.to}>
                {r.id} → {r.to}
              </small>
            )),
        }}
      />
    </div>
  )
}
function RuleList({ editor, id, item, field }: GameProps & { item: Entity; field?: string }) {
  return (
    <>
      {!item.rules.length && <p className="author-empty">등록된 규칙이 없습니다.</p>}
      <div className="author-list">
        {item.rules.map((r, i) => {
          const name = r.id ?? '#' + (i + 1)
          return (
            <div key={name}>
              <button
                className="author-item"
                aria-label={name + ' 규칙 편집'}
                disabled={!r.id}
                onClick={() => editor.form(id, ruleDraft(item.id, field ?? '', r))}
              >
                <span>
                  {name}
                  <small>
                    {r.trigger.kind === 'event' ? r.trigger.name : r.trigger.kind} →{' '}
                    {r.effects.map((e) => e.kind).join(', ')}
                  </small>
                </span>
              </button>
              {r.id && (
                <Button
                  label={name + ' 규칙 삭제'}
                  icon={Trash2}
                  onClick={() =>
                    editor.form(id, {
                      kind: 'delete',
                      label: name,
                      edit: { kind: 'delete-rule', owner: item.id, field: name },
                    })
                  }
                />
              )}
            </div>
          )
        })}
      </div>
      {item.rules.some((r) => !r.id) && <small>이름 없는 규칙은 선언 편집기에서 ID를 지정하세요.</small>}
    </>
  )
}
export function RuleEditor({ editor, id }: GameProps) {
  const target = entityTarget(editor, id)
  const item = editor.game.world.simulation?.game.entities.find((e) => e.id === target)
  const draft = editor.forms.get(id)
  const field = item?.components.find((c) => c.kind === 'component')
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          target: <TargetPicker {...{ editor, id }} disabled={!!draft} />,
          form: draft ? (
            <GameFields {...{ editor, id }} />
          ) : (
            !item && <p className="author-empty">이벤트를 받을 엔티티를 선택하세요.</p>
          ),
          create: !draft && item && (
            <div className="caption-row">
              <strong>규칙 · {item.rules.length}</strong>
              <Button
                textOnly
                icon={Plus}
                text="규칙 추가"
                label="규칙 추가"
                onClick={() => editor.form(id, ruleDraft(item.id, field?.id ?? ''))}
              />
            </div>
          ),
          rules: !draft && item && <RuleList {...{ editor, id, item }} field={field?.id} />,
        }}
      />
    </div>
  )
}
