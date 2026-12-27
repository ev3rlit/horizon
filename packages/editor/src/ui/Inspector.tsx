import { useLayoutEffect, useRef, useMemo } from 'react'
import { Check, X, Focus, RotateCcw, Move3D } from 'lucide-react'
import { beginField, fields } from '../model/edit'
import type { Editor } from '../model/editor'
import type { Feature } from '../../../engine/src/world'
import { origin } from '../model/position'
import { PositionForm } from './Position'
import { Button } from './controls'

import { rowsOf } from '../panels/controls'
import { inspectStructure, type Inspection } from '../panels/inspection-view'
import type { PanelDefinition } from '../panels/definition'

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

function useInspection(editor: Editor, def: PanelDefinition, feature?: Feature) {
  const world = editor.game.world
  const view = useMemo(
    () => (feature?.id ? inspectStructure(def, feature, world) : undefined),
    [def, feature, world],
  )
  useLayoutEffect(() => () => view?.dispose(), [view])
  return view
}

type Field = Inspection['rows'][number]

function commitField(editor: Editor, id: string, view?: Inspection) {
  const draft = editor.drafts.get(id)
  if (!draft || editor.busy || !draft.text.trim()) return
  // Selection may have moved since focus. Commit only against the original binding and revision.
  const row = view?.rows.find((r) => r.property === draft.field.property)
  if (view && row && draft.field.id === view.title) {
    try {
      if (view.change(row.node, Number(draft.text)) !== draft.field.property) return
    } catch (error) {
      editor.report(error)
      return
    }
  }
  void editor.commit(id)
}

function FieldInput({
  editor,
  id,
  view,
  row,
}: {
  editor: Editor
  id: string
  view: Inspection
  row: Field
}) {
  const { label, property, node } = row
  const { min, max, step, value } = node.props
  const draft = editor.drafts.get(id)
  const here = draft?.field.property === property && draft?.field.id === view.title
  const binding = useRef<ReturnType<typeof beginField>>(undefined)
  useLayoutEffect(() => {
    if (!draft) binding.current = undefined
  }, [draft])
  if (!property) return <output aria-label={label}>{String(node.props.text)}</output>
  return (
    <input
      aria-label={label}
      type="number"
      required
      min={Number(min)}
      max={Number(max)}
      step={typeof step === 'number' ? step : 'any'}
      value={here ? draft.text : Number(value)}
      readOnly={editor.motions.has(id) || (!!draft && !here)}
      onFocus={(e) => {
        binding.current = beginField(editor.game, view.title, property)
        e.target.select()
      }}
      onChange={(e) => editor.input(id, property, e.target.value, binding.current)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') {
          e.preventDefault()
          if (!e.currentTarget.reportValidity() || !here) return
          e.currentTarget.blur()
          commitField(editor, id, view)
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          editor.discard(id)
          e.currentTarget.blur()
        }
      }}
    />
  )
}

function InspectionFields({
  editor,
  id,
  view,
  highlight,
}: {
  editor: Editor
  id?: string
  view: Inspection
  highlight?: string
}) {
  const draft = id ? editor.drafts.get(id) : undefined
  return (
    <div className="field-list">
      {view.rows.map((row) => {
        const dirty = draft && draft.field.property === row.property && draft.field.id === view.title
        return (
          <label
            className={'field' + (dirty ? ' dirty' : '')}
            key={row.node.key}
            data-control={row.node.source.part}
            data-highlight={row.node.source.part === highlight || undefined}
          >
            <span>{row.label}</span>
            <span className="numeric">
              {id ? (
                <FieldInput {...{ editor, id, view, row }} />
              ) : row.property ? (
                <input
                  type="number"
                  aria-label={row.label}
                  tabIndex={-1}
                  readOnly
                  value={Number(row.node.props.value)}
                />
              ) : (
                <output>{String(row.node.props.text)}</output>
              )}
              <span>{row.unit}</span>
            </span>
          </label>
        )
      })}
    </div>
  )
}

function Coordinates({ feature }: { feature: Feature }) {
  return (
    <div className="origin">
      <span>
        {feature.kind === 'viaduct' ? '시작점' : '위치'} <small>m</small>
      </span>
      <div>
        {origin(feature).map((value, i) => (
          <span key={i}>
            <b>{'XYZ'[i]}</b> {value}
          </span>
        ))}
      </div>
    </div>
  )
}

export function InspectorPreview({
  editor,
  def,
  highlight,
}: {
  editor: Editor
  def: PanelDefinition
  highlight?: string
}) {
  const selected = rowsOf(def).rows.find((r) => r.item.id === highlight)?.item.binding
  const target = editor.currentFeature()
  const candidates = editor.game.world.architecture.features.filter(
    (f) => f.id && (selected?.source !== 'feature' || Object.hasOwn(f, selected.field!)),
  )
  const feature = candidates.find((f) => f.id === target) ?? candidates[0]
  const view = useInspection(editor, def, feature)
  return view && feature ? (
    <div className="inspector-body">
      <div className="feature-heading">
        <div>
          <strong>{view.title}</strong>
          <small>{view.category}</small>
        </div>
      </div>
      <InspectionFields {...{ editor, view, highlight }} />
      <Coordinates feature={feature} />
    </div>
  ) : (
    <small>대상 없음</small>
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
  const feature = editor.game.world.architecture.features.find((f) => f.id && f.id === target)
  const view = useInspection(editor, editor.definition(id), feature)
  const draft = editor.drafts.get(id)
  const motion = editor.motions.get(id)
  const active = view?.rows.find((r) => r.property === draft?.field.property)
  return (
    <div className="inspector-body">
      {motion && <PositionForm editor={editor} id={id} draft={motion} />}
      {draft && (
        <div className="pending" role="status">
          <span>
            <b>{draft.field.id}</b> · {active?.label ?? fields[draft.field.property][0]} {draft.text}{' '}
            {draft.field.unit}
          </span>
          <Button
            label="초안 적용"
            icon={Check}
            disabled={editor.busy || !draft.text.trim()}
            onClick={() => commitField(editor, id, view)}
          />
          <Button label="초안 취소" icon={X} onClick={() => editor.discard(id)} />
        </div>
      )}
      {feature && view ? (
        <>
          <div className="feature-heading">
            <div>
              <strong title={view.title}>{view.title}</strong>
              <small>{view.category}</small>
            </div>
            {!motion && (
              <Button
                label={String(view.move.props.name)}
                icon={Move3D}
                disabled={!!draft || editor.busy}
                onClick={() => {
                  if (view.activate(view.move) === 'move') editor.beginMotion(id)
                }}
              />
            )}
            <Button
              label={String(view.focus.props.name)}
              icon={Focus}
              onClick={() => {
                if (view.activate(view.focus) === 'focus') focus(feature)
              }}
            />
          </div>
          <InspectionFields key={feature.id} {...{ editor, id, view }} />
          {!motion && <Coordinates feature={feature} />}
        </>
      ) : (
        <div className="empty">
          <strong>{target ? target + ' · 대상 없음' : '선택한 대상이 없습니다.'}</strong>
          {target && (
            <Button
              label="삭제 취소"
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
