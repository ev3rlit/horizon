import { Plus, Trash2 } from 'lucide-react'
import type { Editor } from '../model/editor'
import { fields, type Property } from '../model/edit'
import { parameters, type Parameter } from '../model/parameters'
import { registryFor } from '../model/registry'
import type { Composer, Edit } from '../panels/composer'
import { palette, needsEntity, descendants } from '../panels/composer'
import { bindingName, groups, sources, type Control, type Binding } from '../panels/controls'
import { bindSource, choices, eventsFor } from '../panels/candidates'
import { keyOf, nameOf } from '../panels/recipes'
import { Entry } from './GameFields'
import { Button } from './controls'

type Props = { editor: Editor; composer: Composer; entity: string; edit: (edit: Edit) => void }
type Source = Binding['source']
type Change = (patch: Partial<Omit<Control, 'id'>>) => void
export const inspectorKinds = ['number', 'value'] as const

function InspectorProperties({
  row,
  editor,
  patch,
}: Pick<Props, 'editor'> & { row: Control; patch: Change }) {
  const source = row.binding?.source === 'parameter' ? 'parameter' : 'feature'
  const field = row.binding?.field
  const fieldLabel = (kind: typeof source, id: string) =>
    kind === 'feature' ? fields[id as Property][0] : parameters[id as Parameter].name
  const bind = (next: typeof source, selection?: string, kind = row.kind) => {
    const binding = bindSource(next, { ...row, kind }, editor.game, '', [], selection)
    const automatic =
      row.label === palette[row.kind] || (field && row.label === fieldLabel(source, field))
    patch({
      kind,
      binding,
      unit: undefined,
      ...(automatic && binding.field && { label: fieldLabel(next, binding.field) }),
    })
  }
  return (
    <section>
      <Entry name="표시 이름" value={row.label} set={(label) => patch({ label })} />
      <Entry
        name="요소 종류"
        value={row.kind}
        options={inspectorKinds.map((kind) => [kind, palette[kind]] as const)}
        set={(kind) => bind(kind === 'number' ? 'feature' : source, field, kind as Control['kind'])}
      />
      <Entry
        name="연결 종류"
        value={source}
        fixed={row.kind === 'number'}
        options={
          row.kind === 'number'
            ? [['feature', sources.feature]]
            : [
                ['feature', sources.feature],
                ['parameter', sources.parameter],
              ]
        }
        set={(value) => bind(value === 'parameter' ? 'parameter' : 'feature')}
      />
      <Entry
        name={sources[source]}
        value={field ?? ''}
        options={choices(editor.game, '', source, row.kind).map(
          (id) => [id, fieldLabel(source, id)] as const,
        )}
        set={(id) => bind(source, id)}
      />
    </section>
  )
}

const text = (n: number | undefined) => (n === undefined ? '' : String(n))
const optional = (value: string) => (value === '' ? undefined : Number(value))
function Connect({ editor, composer, entity, row, patch }: Props & { row: Control; patch: Change }) {
  const d = composer.current
  const b = row.binding
  const value = b?.source
  const select = (v: string) =>
    patch({ binding: v ? bindSource(v as Source, row, editor.game, entity, d.inputs) : undefined })
  const candidates = b ? choices(editor.game, entity, b.source, row.kind) : []
  const event = value === 'event' && eventsFor(editor.game, entity).find((e) => e.name === b?.field)
  const data = event && typeof b?.payload === 'object' ? b.payload : {}
  if (row.kind === 'panel') {
    const available = registryFor(editor.notes)
      .all()
      .filter((p) => p.renderer === 'controls' && p.presentation !== 'inspector')
    return (
      <>
        <Entry
          name="포함할 패널"
          value={row.panel ? nameOf(row.panel) : ''}
          options={available.map((p) => [nameOf(p), p.title + ' · v' + p.version] as const)}
          set={(s) => {
            const panel = available.find((p) => nameOf(p) === s)
            if (panel) patch({ panel: keyOf(panel), label: panel.title })
          }}
        />
        <small>
          선택한 버전의 입력과 속성을 공유합니다. 포함한 패널을 변경해도 이전 버전의 구성은 유지됩니다.
        </small>
      </>
    )
  }
  if (groups.has(row.kind)) return <small>자식 요소의 상위 그룹에서 이 그룹을 선택하세요.</small>
  return (
    <>
      <Entry
        name="연결 종류"
        value={value ?? ''}
        options={[
          ['', '연결 안 함'],
          ...Object.entries(sources).map(([key, name]) => [key, name] as const),
        ]}
        set={select}
      />
      {b && needsEntity(b.source) && (
        <Entry
          name="연결할 입력"
          value={b.input ?? ''}
          options={d.inputs}
          set={(input) => patch({ binding: { ...b, input } })}
        />
      )}
      {b && b.source === 'property' ? (
        <Entry
          name="속성 키"
          value={b.field ?? ''}
          set={(field) => patch({ binding: { ...b, field } })}
        />
      ) : (
        b &&
        b.source !== 'restart' &&
        b.source !== 'identity' && (
          <>
            <Entry
              name={
                b.source === 'event'
                  ? '이벤트'
                  : b.source === 'parameter'
                    ? '월드 속성'
                    : b.source === 'feature'
                      ? '구조물 속성'
                      : '컴포넌트'
              }
              value={bindingName(b) ?? ''}
              options={candidates}
              set={(field) => {
                const binding = bindSource(b.source, row, editor.game, entity, d.inputs, field)
                patch({ binding })
              }}
            />
            {!candidates.length && (
              <small>연결할 항목이 없습니다. 미리볼 대상과 선언을 확인하세요.</small>
            )}
          </>
        )
      )}
      {event &&
        b &&
        (event.fields ? (
          event.fields.map((f) => (
            <div key={f.id}>
              <Entry
                name={'입력값 ' + f.id}
                number
                value={text(data[f.id])}
                set={(v) => patch({ binding: { ...b, payload: { ...data, [f.id]: Number(v) } } })}
              />
              <small>
                {f.input.kind === 'integer' ? '정수' : '숫자'} · {f.input.min} ~ {f.input.max}
              </small>
            </div>
          ))
        ) : (
          <Entry
            name="이벤트 값"
            number
            value={typeof b.payload === 'number' ? String(b.payload) : '1'}
            set={(s) => patch({ binding: { ...b, payload: Number(s) } })}
          />
        ))}
      {value === 'runtime' && <small>플레이 중인 사본에서 읽습니다. 초기값은 그대로 유지됩니다.</small>}
      {value === 'initial' && (
        <small>문서의 초기값입니다. 적용한 변경은 다음 실행부터 반영됩니다.</small>
      )}
      {row.kind === 'select' && (
        <Entry
          name="선택지"
          value={row.options?.join(',') ?? ''}
          set={(s) => patch({ options: s.split(',') })}
        />
      )}
    </>
  )
}
export function ComposerProperties(props: Props) {
  const { composer: c, edit } = props
  const d = c.current
  const row = d.rows.find((r) => r.id === c.selected)
  const patch: Change = (values) => row && edit({ kind: 'patch', id: row.id, values })
  if (d.base?.presentation === 'inspector') {
    return (
      <aside className="composer-properties">
        {row && <InspectorProperties editor={props.editor} row={row} patch={patch} />}
      </aside>
    )
  }
  const nestedInputs =
    c.preview?.inputs.filter((p) => p.type === 'entity' && !d.inputs.includes(p.id)) ?? []
  const family = descendants(d.rows, row?.id ?? '')
  const parents = d.rows.filter((r) => groups.has(r.kind) && !family.has(r.id))
  const addInput = () => {
    let name = 'target',
      i = 2
    while (d.inputs.includes(name)) name = 'target-' + i++
    edit({ kind: 'input', at: d.inputs.length, name })
  }
  return (
    <aside className="composer-properties">
      <section>
        <div className="caption-row">
          <strong>공개 입력</strong>
          <Button icon={Plus} label="엔티티 입력 추가" text="엔티티" onClick={addInput} />
        </div>
        {!d.inputs.length && !nestedInputs.length && (
          <small>실행과 게임 속성을 연결하려면 엔티티 입력을 추가하세요.</small>
        )}
        {c.preview?.inputs
          .filter((p) => p.type === 'feature')
          .map((p) => (
            <small key={p.id}>구조물 속성 · {p.id}</small>
          ))}
        {nestedInputs.map((p) => (
          <small key={p.id}>포함한 패널에서 전달 · {p.id}</small>
        ))}
        {d.inputs.map((name, i) => (
          <div className="public-input" key={i}>
            <Entry
              name={'입력 ' + (i + 1)}
              value={name}
              set={(next) => edit({ kind: 'input', at: i, name: next })}
            />
            <Button
              icon={Trash2}
              label={name + ' 입력 제거'}
              onClick={() => edit({ kind: 'input', at: i })}
            />
          </div>
        ))}
      </section>
      {row && (
        <>
          <section>
            <div className="caption-row">
              <strong>요소 속성</strong>
              <small>{row.id}</small>
            </div>
            <Entry name="표시 이름" value={row.label} set={(label) => patch({ label })} />
            <Entry
              name="요소 종류"
              value={row.kind}
              options={Object.entries(palette).map(([k, v]) => [k, v] as const)}
              set={(s) => {
                const kind = s as Control['kind']
                patch({
                  kind,
                  binding: groups.has(kind) || kind === 'panel' ? undefined : row.binding,
                  panel: kind === 'panel' ? row.panel : undefined,
                })
              }}
            />
            <Connect {...props} row={row} patch={patch} />
          </section>
          <section>
            <strong>배치</strong>
            <Entry
              name="상위 그룹"
              value={row.parent ?? ''}
              options={[['', '최상위'], ...parents.map((q) => [q.id, q.label] as const)]}
              set={(v) => patch({ parent: v || undefined })}
            />
            <Entry
              name="너비 칸"
              value={text(row.width)}
              number
              set={(v) => patch({ width: optional(v) })}
            />
            <Entry
              name="최소 높이"
              value={text(row.height)}
              number
              set={(v) => patch({ height: optional(v) })}
            />
            <small>너비는 1~12칸, 최소 높이는 28~600px입니다. 비워 두면 그룹에 맞춥니다.</small>
            {['number', 'progress', 'slider', 'value'].includes(row.kind) && (
              <>
                <Entry
                  name="최솟값"
                  value={text(row.min)}
                  number
                  set={(v) => patch({ min: optional(v) })}
                />
                <Entry
                  name="최댓값"
                  value={text(row.max)}
                  number
                  set={(v) => patch({ max: optional(v) })}
                />
                <Entry name="단위" value={row.unit ?? ''} set={(s) => patch({ unit: s || undefined })} />
                {['number', 'slider'].includes(row.kind) && (
                  <Entry
                    name="증감 단위"
                    value={text(row.step)}
                    number
                    set={(v) => patch({ step: optional(v) })}
                  />
                )}
              </>
            )}
          </section>
        </>
      )}
      <section>
        <strong>패널 기본 크기</strong>
        <Entry
          name="패널 너비"
          value={text(d.size[0])}
          number
          set={(v) => edit({ kind: 'settings', values: { size: [Number(v), d.size[1]] } })}
        />
        <Entry
          name="패널 높이"
          value={text(d.size[1])}
          number
          set={(v) => edit({ kind: 'settings', values: { size: [d.size[0], Number(v)] } })}
        />
      </section>
    </aside>
  )
}
