import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, RotateCcw, RotateCw, Undo2, X } from 'lucide-react'
import { declarationWriter } from '../../../engine/src/authoring'
import {
  inspectModel,
  inspectModelArguments,
  materializeModel,
  modelWorkshop,
  openModelDocument,
  proposeModelEdit,
  type ModelArgument,
  type ModelAssets,
  type ModelDocument,
  type ModelFrame,
} from '../../../engine/src/modeling/index'
import { EngineFault, type SourcePath } from '../../../engine/src/result'
import { download } from '../host/files'
import { readModelAssets } from '../host/source'
import { confirmModelPreview, paintModelPreview, projectModelPreview } from '../host/model-preview'
import { Button, Modal } from './controls'
import './model-inspector.css'

type Props = {
  source: unknown
  scope: string
  format: 'json' | 'yaml'
  apply: (text: string) => boolean
  close: () => void
}
let generation = 0
const name = (arg: ModelArgument) => arg.call + '.' + arg.field
const path = (value: SourcePath) =>
  value
    .map((token, i) => (typeof token === 'number' ? '[' + token + ']' : (i ? '.' : '') + token))
    .join('')
const angle = -0.44
type Projection = ReturnType<typeof projectModelPreview>

export function ModelInspector(props: Props) {
  const [opened, show] = useState<ReturnType<typeof openModelDocument>>()
  const [assets, approve] = useState<ModelAssets>()
  const [error, report] = useState('')
  const [reading, wait] = useState(false)
  async function load(file: File) {
    wait(true)
    try {
      approve(await readModelAssets(file))
      report('')
    } catch (err) {
      report(err instanceof Error ? err.message : String(err))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    const result = openModelDocument(props.source, {
      scope: { id: props.scope, generation: ++generation },
      definitions: modelWorkshop(props.source),
      assets,
    })
    show(result)
    return () => {
      if (result.ok) result.value.dispose()
    }
  }, [props.source, props.scope, assets])
  if (!opened) return null
  return (
    <Modal
      title={'3D 모델 편집' + (opened.ok ? ' · ' + opened.value.read().model.plan.source.id : '')}
      close={props.close}
    >
      {opened.ok ? (
        <Inspector {...props} doc={opened.value} />
      ) : (
        <div className="model-fields">
          <span role="alert">{error || opened.error.code + ' · ' + path(opened.error.path)}</span>
          {(assets || opened.error.code === 'model.missingAsset') && (
            <label>
              모델 에셋 파일
              <small>이 모델에 사용할 형상, 리그, 가중치를 선택하세요. 원본은 그대로 유지됩니다.</small>
              <input
                type="file"
                aria-label="모델 에셋 파일"
                accept=".json,.yaml,.yml"
                disabled={reading}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (file) void load(file)
                }}
              />
            </label>
          )}
        </div>
      )}
    </Modal>
  )
}
function Inspector({ doc, apply, format, close }: Props & { doc: ModelDocument }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [model, update] = useState(doc.read().model)
  const [selection, select] = useState({ part: model.parts[0]?.id, face: '' })
  const [view, display] = useState<{ map: Projection; frame: ModelFrame }>()
  const [yaw, rotate] = useState(angle)
  const [argument, choose] = useState('')
  const [typing, draft] = useState<string>()
  const [fault, report] = useState('')
  const [busy, wait] = useState(true)
  const summary = useMemo(() => inspectModel(model), [model])
  const part = summary.parts.find((p) => p.id === selection.part)
  const args = useMemo(() => inspectModelArguments(model, part?.id), [model, part])
  const field = args.find((x) => name(x) === argument) ?? args[0]
  const original =
    field && (typeof field.before === 'string' ? field.before : JSON.stringify(field.before))
  const state = doc.read()
  const selected = part?.id
  const mark = selection.face
  const writer = useMemo(() => declarationWriter(format), [format])
  const revision = model.plan.revision
  const current = view?.frame.evaluation === state.evaluation && !busy
  function highlight(part: string, face: string) {
    if (!current || !view) return
    try {
      paintModelPreview(canvas.current, view.map, part, face)
      select({ part, face })
      draft(undefined)
      report('')
    } catch (error) {
      report(error instanceof EngineFault ? error.data.code : 'editor.modelCanvas')
    }
  }
  useLayoutEffect(() => {
    const pending = new AbortController()
    let map: Projection
    wait(true)
    void doc
      .present({
        view: 'inspector',
        device: 0,
        async submit(_, signal) {
          const mesh = materializeModel(model.parts, revision)
          if (!mesh.ok) throw new EngineFault(mesh.error)
          map = projectModelPreview(mesh.value, yaw, 0.6)
          const confirmed = confirmModelPreview(
            canvas.current,
            map,
            selected,
            mark,
            AbortSignal.any([pending.signal, signal]),
          )
          return { value: mesh.value, confirmed, release() {} }
        },
      })
      .then((result) => {
        if (pending.signal.aborted) return
        wait(false)
        if (!result.ok) {
          report(result.error.code)
          return
        }
        report('')
        display({ map, frame: result.value })
      })
    return () => {
      pending.abort()
    }
  }, [model, revision, doc, yaw])

  function change(undo = false) {
    if (!current) return
    try {
      const result = (() => {
        if (undo) return doc.undo(revision)
        if (!field || field.upstream || typing === undefined) return
        const value = typeof field.before === 'string' || !typing.trim() ? typing : JSON.parse(typing)
        const proposal = proposeModelEdit(model.plan, state.scope, field, value)
        const job = doc.stage(proposal)
        return job.ok ? job.value.complete() : job
      })()
      if (!result) return
      if (!result.ok) {
        report(result.error.code + ' · ' + path(result.error.path))
        return
      }
      const next = result.value.model
      const owner = next.parts.find((p) => p.id === selected)
      if (!owner || !owner.solid.faces.some((f) => JSON.stringify(f.key) === mark))
        select({ part: owner?.id ?? next.parts[0]?.id, face: '' })
      draft(undefined)
      report('')
      update(next)
    } catch (error) {
      report(error instanceof SyntaxError ? '입력한 JSON 값을 확인하세요.' : String(error))
    }
  }
  function save(copy: boolean) {
    const result = writer(model.plan.source)
    if (!result.ok) {
      report(result.error.code)
      return
    }
    if (copy)
      download(
        new Blob([result.value], { type: 'application/' + format }),
        model.plan.source.id + '.' + format,
      )
    else if (apply(result.value)) close()
    else report('원본이 변경됐습니다. 편집한 사본을 저장한 뒤 다시 여세요.')
  }
  function pick(x: number, y: number) {
    if (!view || !current) return
    const hit = view.map.hit(x, y)
    if (!hit) return
    const result = doc.pick(view.frame, hit)
    if (!result.ok) {
      report(result.error.code)
      return
    }
    highlight(result.value.part, JSON.stringify(result.value.face))
  }
  return (
    <div className="model-inspector">
      <div className="model-studio">
        <div className="model-caption">
          <span>{model.plan.source.library}</span>
          <span>
            평가 v{revision} · 표시 {view ? 'v' + view.frame.revision : '준비 중'}
          </span>
        </div>
        <canvas
          aria-label="모델 3D 선택"
          aria-busy={busy}
          width={1120}
          height={760}
          ref={canvas}
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect()
            pick(((e.clientX - b.left) / b.width) * 1120, ((e.clientY - b.top) / b.height) * 760)
          }}
        />
        <div className="model-caption">
          <span>면을 눌러 선택하세요</span>
          <div>
            <Button label="왼쪽으로 회전" icon={RotateCcw} onClick={() => rotate(yaw - 0.45)} />
            <Button label="오른쪽으로 회전" icon={RotateCw} onClick={() => rotate(yaw + 0.45)} />
          </div>
        </div>
      </div>
      <div className="model-fields">
        <label>
          선택한 부품
          <select
            aria-label="선택한 부품"
            value={selected}
            disabled={!current}
            onChange={(e) => highlight(e.target.value, '')}
          >
            {summary.parts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
              </option>
            ))}
          </select>
        </label>
        {part && (
          <div className="model-facts">
            <span>면 {part.faces}개</span>
            <span>정점 {part.vertices}개</span>
            <span>{part.volume === null ? '열린 표면' : Number(part.volume.toFixed(3)) + ' m³'}</span>
          </div>
        )}
        {mark && (
          <code title={mark} aria-label="선택한 면">
            {mark}
          </code>
        )}
        {field && (
          <>
            <label>
              원본 인수
              <select
                aria-label="원본 인수"
                value={name(field)}
                onChange={(e) => {
                  choose(e.target.value)
                  draft(undefined)
                  report('')
                }}
              >
                {args.map((item) => (
                  <option key={name(item)} value={name(item)}>
                    {name(item)}
                  </option>
                ))}
              </select>
            </label>
            <code>{path(field.path)}</code>
            {field.upstream ? (
              <p>상위 호출 {field.upstream}의 입력을 수정하세요.</p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  change()
                }}
              >
                <div className="model-value">
                  <input
                    aria-label="인수 값"
                    value={typing ?? original}
                    onChange={(e) => {
                      draft(e.target.value)
                      report('')
                    }}
                  />
                  <small>{field.unit}</small>
                  <Button
                    type="submit"
                    icon={Check}
                    label="인수 적용"
                    text="적용"
                    disabled={!current || typing === undefined}
                  />
                  <Button
                    icon={X}
                    label="입력 취소"
                    disabled={typing === undefined}
                    onClick={() => {
                      draft(undefined)
                      report('')
                    }}
                  />
                </div>
              </form>
            )}
            <small>영향받는 배치 · {field.affects.length}개</small>
            <div className="model-impact">
              {field.affects.slice(0, 4).map((label) => (
                <span key={label}>{label}</span>
              ))}
              {field.affects.length > 4 && <span>+{field.affects.length - 4}</span>}
            </div>
          </>
        )}
        {fault && <span role="alert">{fault}</span>}
      </div>
      <div className="model-buttons">
        <Button
          label="모델 편집 되돌리기"
          icon={Undo2}
          text="되돌리기"
          disabled={!current || revision === 0}
          onClick={() => change(true)}
        />
        <Button
          label="모델 사본 저장"
          icon={Download}
          text={format.toUpperCase() + ' 저장'}
          onClick={() => save(true)}
        />
        <Button
          className="primary"
          label="선언에 반영"
          text="선언에 반영"
          icon={Check}
          disabled={!current || typing !== undefined}
          onClick={() => save(false)}
        />
      </div>
    </div>
  )
}
