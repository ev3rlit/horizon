import { useState } from 'react'
import { Check, X, Play } from 'lucide-react'
import { attempt, type EngineIssue } from '../../../../src/engine/result'
import type { Editor } from '../model/editor'
import { type Parameter, getParameter } from '../model/parameters'
import { planWorld, type Property } from '../model/edit'
import { rowsOf, type Control } from '../panels/controls'
import { readControl, runButton } from '../panels/interaction'
import { resolveForm } from '../panels/forms'
import { columnOf } from '../../../../src/engine/composition/model'
import type { PanelDefinition } from '../panels/definition'
import { registryFor } from '../model/registry'
import { Button } from './controls'
import { Failure } from './Failure'
import { TargetPicker } from './GamePanels'
import { ControlField, ControlGrid } from './ControlField'

type Props = { editor: Editor; id: string }
export function PanelRows({
  editor,
  id,
  def,
  preview,
}: {
  def: PanelDefinition
  preview?: { entity?: string; feature?: string; highlight?: string }
} & Props) {
  const [error, fail] = useState<EngineIssue>()
  const form = editor.forms.get(id)?.form
  const { rows } = rowsOf(def)
  const props = editor.propertiesOf(id)
  const settings = editor.settings.get(id)
  const draft = editor.properties.get(id)
  const feature = editor.drafts.get(id)
  const render = (row: Control) => {
    if (row.panel) {
      const child = registryFor(editor.notes).get(row.panel.id, row.panel.version)
      return (
        <section className="author-embedded">
          {rows.find((r) => r.item.id === row.parent)?.item.kind !== 'tabs' && (
            <strong>{row.label}</strong>
          )}
          <PanelRows {...{ editor, id, preview }} def={child} />
        </section>
      )
    }
    const b = row.binding
    if (!b) return <ControlField row={row} disabled />
    if (b.source === 'property' && b.field) {
      const field = b.field
      return (
        <ControlField
          row={row}
          value={settings?.inputs[field] ?? props[field]}
          disabled={!!preview || !!form || !!feature || !!draft}
          change={(value) => editor.setSetting(id, field, value)}
          submit={() => void editor.commitSettings(id)}
          cancel={() => editor.discard(id)}
        />
      )
    }
    if (row.kind === 'button') {
      return (
        <ControlField
          row={row}
          disabled={!!preview || !editor.playback.baseline}
          invoke={() => {
            const result = runButton(editor, id, def, row, !!preview)
            fail(result.ok ? undefined : result.error)
          }}
        />
      )
    }
    if (b.source === 'runtime' && !editor.playback.baseline) return <ControlField row={row} disabled />
    const read = attempt(
      () => readControl(editor, id, def, row, preview),
      'validation',
      'control.invalid',
    )
    if (!read.ok)
      return (
        <div>
          <small>{row.label}</small>
          <Failure error={read.error} />
        </div>
      )
    const { info, value, target } = read.value
    const field = info.field
    if (b.source === 'initial' && target && field) {
      const editing =
        form?.kind === 'initial' &&
        form.owner === target &&
        columnOf(form.field.ref) === columnOf(field.ref)
      const set = (text: string | boolean) => {
        editor.form(id, {
          kind: 'initial',
          owner: target,
          field,
          initial: String(text),
          range: {
            ...(row.min !== undefined && { min: row.min }),
            ...(row.max !== undefined && { max: row.max }),
          },
        })
      }
      return (
        <div title={info.path.join('.')} data-path={info.path.join('.')}>
          <ControlField
            row={{ min: info.min, max: info.max, unit: info.unit, ...row }}
            value={editing ? (info.type === 'boolean' ? form.initial === 'true' : form.initial) : value}
            disabled={!!preview || !!settings || !!draft || !!feature || (!!form && !editing)}
            change={set}
            submit={() => void editor.commitForm(id)}
            cancel={() => editor.discard(id)}
          />
        </div>
      )
    }
    const entry = { min: info.min, max: info.max, unit: info.unit, ...row }
    const parameter = b.source === 'parameter' ? (b.field as Parameter) : undefined
    const editing = feature?.field.property === b.field && feature?.field.id === editor.target(id)
    const pending = parameter ? draft?.values[parameter] : editing ? feature?.text : undefined
    const submit = () => (parameter ? void editor.commitParameters(id) : void editor.commit(id))
    return (
      <div title={info.path.join('.')} data-path={info.path.join('.')}>
        <ControlField
          row={entry}
          value={pending ?? value}
          disabled={
            !!preview ||
            !!form ||
            !!settings ||
            !info.write ||
            (parameter ? !!feature : !!draft || (!!feature && !editing))
          }
          change={(raw) =>
            parameter
              ? editor.setParameter(id, parameter, String(raw))
              : editor.input(id, b.field as Property, String(raw))
          }
          submit={submit}
          cancel={() => editor.discard(id)}
        />
      </div>
    )
  }
  return (
    <>
      <ControlGrid items={rows.map((r) => r.item)} render={render} highlight={preview?.highlight} />
      {error && <Failure error={error} />}
    </>
  )
}
export function ControlPanel({ editor, id }: Props) {
  const def = editor.definition(id)
  const draft = editor.properties.get(id)
  const feature = editor.drafts.get(id)
  const preview = draft ? editor.previewParameters(id) : undefined
  const plan = rowsOf(def)
  const settings = editor.settings.get(id)
  const check = editor.previewSettings(id)
  const gameDraft = editor.forms.get(id)
  const form = gameDraft?.form
  const edit = gameDraft && resolveForm(gameDraft)
  const next = edit?.ok ? planWorld(editor.game, [edit.value]) : edit
  const inputs = def.inputs.filter((p) => p.type === 'entity')
  const run = editor.playback
  return (
    <div className="studio-panel author-panel">
      {inputs.map((p) => (
        <TargetPicker
          key={p.id}
          editor={editor}
          id={id}
          input={p.id}
          name={inputs.length === 1 ? '대상 엔티티' : p.id + ' · 엔티티'}
          disabled={!!gameDraft}
        />
      ))}
      {def.targets.includes('feature') && (
        <label className="author-field">
          <span>대상 구조물</span>
          <select
            aria-label="대상 구조물"
            value={editor.target(id) ?? ''}
            disabled={!!feature}
            onChange={(e) =>
              editor.layout(
                [{ kind: 'target', id, target: { kind: 'feature', id: e.target.value } }],
                editor.canvasOf(id),
              )
            }
          >
            <option value="" disabled>
              구조물 선택
            </option>
            {editor.game.world.architecture.features.map(
              (f) => f.id && <option key={f.id}>{f.id}</option>,
            )}
          </select>
        </label>
      )}
      {def.capabilities.includes('run') && (
        <div className="caption-row">
          <small>
            편집 v{editor.game.revision} · {run.baseline ? '실행 v' + run.baseline.revision : '정지됨'}
          </small>
          {!run.baseline && (
            <Button
              icon={Play}
              label="플레이 시작"
              text="플레이 시작"
              onClick={() => run.command(editor.game, { kind: 'start' })}
            />
          )}
        </div>
      )}
      <PanelRows {...{ editor, id, def }} />
      {settings && check && (
        <div className="author-preview" role="status">
          <small>패널 설정 미리보기 · 개인 배치</small>
          {Object.entries(settings.inputs).map(([key, next]) => (
            <p key={key}>
              {key} · {String(settings.original[key] ?? '—')} → {String(next)}
            </p>
          ))}
          {!check.ok && <Failure error={check.error} />}
          <div className="actions">
            <Button label="설정 취소" icon={X} text="취소" onClick={() => editor.discard(id)} />
            <Button
              label="설정 적용"
              icon={Check}
              text="적용"
              className="primary"
              disabled={!check.ok || editor.busy}
              onClick={() => void editor.commitSettings(id)}
            />
          </div>
        </div>
      )}
      {gameDraft && form?.kind === 'initial' && (
        <div className="author-preview" role="status">
          <small>초기값 변경 · v{gameDraft.revision}</small>
          <p>
            {form.owner}.{columnOf(form.field.ref)} · {String(form.field.initial ?? '')} → {form.initial}
          </p>
          {next && !next.ok && <Failure error={next.error} />}
          <div className="actions">
            <Button label="변경 취소" icon={X} text="취소" onClick={() => editor.discard(id)} />
            <Button
              label="변경 적용"
              icon={Check}
              text="적용"
              className="primary"
              disabled={!next?.ok || editor.busy}
              onClick={() => void editor.commitForm(id)}
            />
          </div>
        </div>
      )}
      {(draft || feature) && (
        <div className="author-preview" role="status">
          <small>변경 미리보기 · v{draft?.revision ?? feature?.field.revision}</small>
          {preview && !preview.ok ? (
            <Failure error={preview.error} />
          ) : draft ? (
            (Object.keys(draft.values) as Parameter[]).map((path) => (
              <p key={path}>
                {path} · {getParameter(editor.game.world, path)} → {draft.values[path]}
              </p>
            ))
          ) : (
            <p>
              {feature?.field.id} · {feature?.text}
            </p>
          )}
          <div className="actions">
            <Button label="변경 취소" icon={X} text="취소" onClick={() => editor.discard(id)} />
            <Button
              label="변경 적용"
              className="primary"
              icon={Check}
              text="적용"
              disabled={editor.busy || (!!preview && !preview.ok)}
              onClick={() => (draft ? void editor.commitParameters(id) : void editor.commit(id))}
            />
          </div>
        </div>
      )}
      <details className="author-origin">
        <summary>
          구성 출처 · {def.id} v{def.version}
        </summary>
        {plan.steps.map((s, i) => (
          <p key={i}>
            <b>{s.id}</b> {s.kind} · {s.source.join('.')}
            {s.previous ? ' ← ' + s.previous.join('.') : ''}
          </p>
        ))}
      </details>
    </div>
  )
}
