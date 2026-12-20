import { useLayoutEffect, useRef } from 'react'
import { Check, X, Focus, RotateCcw, PencilLine, Move3D } from 'lucide-react'
import { beginField, fields, type Property } from '../model/edit'
import type { Editor } from '../model/editor'
import type { Feature } from '../../../../src/engine/world'
import { origin } from '../model/position'
import { PositionForm } from './Position'
import { Button } from './controls'

const labels = { spire: '첨탑', halo: '고리', viaduct: '고가교' }
const fieldSets: Record<Feature['kind'], Property[]> = {
  spire: ['height', 'width', 'yaw'],
  halo: ['radius', 'width', 'yaw', 'tilt', 'segments'],
  viaduct: ['pylon', 'width', 'spans'],
}
export function FeatureIcon({ kind }: { kind: Feature['kind'] }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 32 32"
      className="feature-icon"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinejoin="round"
    >
      {kind === 'spire' ? (
        <>
          <path d="m12 5 5-2 4 2v20l-5 3-4-3zM12 5l4 2 5-2M16 7v21M8 27v-9l4-2m9-5 3 2v14" />
          <path d="M16 7v21l5-3V5z" fill="currentColor" fillOpacity=".22" />
        </>
      ) : kind === 'halo' ? (
        <>
          <ellipse cx="16" cy="16" rx="13" ry="9" transform="rotate(-48 16 16)" />
          <ellipse cx="16" cy="16" rx="10" ry="6" transform="rotate(-48 16 16)" />
        </>
      ) : (
        <path d="M2 15 26 7l4 3-24 9zM6 19v8m9-11v9m10-12v8M8 13V8l3 1v3m8-3V4l3 1v3" />
      )}
    </svg>
  )
}

function FieldInput({
  editor,
  id,
  feature,
  property,
}: {
  editor: Editor
  id: string
  feature: Feature
  property: Property
}) {
  const [label, unit, range] = fields[property]
  const draft = editor.drafts.get(id)
  const here = draft?.field.property === property && draft.field.id === feature.id
  const binding = useRef<ReturnType<typeof beginField>>(undefined)
  // A shortcut may finish the draft while the field keeps keyboard focus.
  // A live draft still owns its original id and revision.
  useLayoutEffect(() => {
    if (!draft) binding.current = undefined
  }, [draft])
  const value = Object.getOwnPropertyDescriptor(feature, property)!.value as number
  return (
    <label className={'field' + (here ? ' dirty' : '')}>
      <span>{label}</span>
      <span className="numeric">
        <input
          aria-label={label}
          type="number"
          required
          min={range.min}
          max={range.max}
          step={range.whole ? 1 : 'any'}
          value={here ? draft.text : value}
          readOnly={editor.motions.has(id) || (!!draft && !here)}
          onFocus={(e) => {
            binding.current = beginField(editor.game, feature.id!, property)
            e.target.select()
          }}
          onChange={(e) => editor.input(id, property, e.target.value, binding.current)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              if (!e.currentTarget.reportValidity() || !here) return
              e.currentTarget.blur()
              void editor.commit(id)
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              editor.discard(id)
              e.currentTarget.blur()
            }
          }}
        />
        <span>{unit}</span>
      </span>
    </label>
  )
}

export function Inspector({
  editor,
  id,
  focus,
}: {
  editor: Editor
  id: string
  focus: (feature: Feature) => void
}) {
  const target = editor.target(id)
  const feature = editor.game.world.architecture.features.find((f) => f.id === target)
  const draft = editor.drafts.get(id)
  const xyz = feature && origin(feature)
  const motion = editor.motions.get(id)
  return (
    <div className="inspector-body">
      {motion && <PositionForm editor={editor} id={id} draft={motion} />}
      {draft && (
        <div className="pending" role="status">
          <PencilLine aria-hidden />
          <span>
            <b>{draft.field.id}</b> · {fields[draft.field.property][0]} {draft.text} {draft.field.unit}
          </span>
          <Button
            label="초안 적용"
            icon={Check}
            disabled={editor.busy || !draft.text.trim()}
            onClick={() => void editor.commit(id)}
          />
          <Button label="초안 취소" icon={X} onClick={() => editor.discard(id)} />
        </div>
      )}
      {feature && xyz ? (
        <>
          <div className="feature-heading">
            <FeatureIcon kind={feature.kind} />
            <div>
              <strong title={feature.id}>{feature.id}</strong>
              <small>
                {labels[feature.kind]} · {feature.kind}
              </small>
            </div>
            {!motion && (
              <Button
                label="위치 편집"
                icon={Move3D}
                disabled={!!draft || editor.busy}
                onClick={() => editor.beginMotion(id)}
              />
            )}
            <Button label="대상 확대" icon={Focus} onClick={() => focus(feature)} />
          </div>
          <div className="field-list" key={feature.id}>
            {fieldSets[feature.kind].map((property) => (
              <FieldInput key={property} {...{ editor, id, feature, property }} />
            ))}
          </div>
          <div className="origin">
            <span>
              {feature.kind === 'viaduct' ? '시작점' : '위치'} <small>m</small>
            </span>
            <div>
              {xyz.map((value, i) => (
                <span key={i}>
                  <b>{'XYZ'[i]}</b> {value}
                </span>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="empty">
          <strong>{target ? target + ' · 대상 없음' : '선택한 대상이 없습니다.'}</strong>
          <p>{target ? 'architecture.features.' + target : '뷰포트에서 구조물을 선택하세요.'}</p>
          {target && (
            <Button
              label="삭제 취소"
              text="게임 실행 취소"
              icon={RotateCcw}
              disabled={!editor.history.peek('undo')}
              onClick={() => void editor.travelGame('undo')}
            />
          )}
        </div>
      )}
    </div>
  )
}
