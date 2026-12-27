import { indexLines, offsetFor } from '../model/reading'
import { ModelInspector } from './ModelInspector'
import type { SourceDraft } from '../model/editor'
import { SourceArea } from './SourceArea'
import { useMemo, useRef, useState, type RefObject } from 'react'
import { stringify } from 'yaml'
import { ArrowRight, Check, Download, Box, FolderOpen, Link2, RotateCcw, Timer } from 'lucide-react'
import type { Diagnostic } from '../../../engine/src/authoring'
import { EngineFault, issue, type SourcePath } from '../../../engine/src/result'
import { serializeWorld } from '../../../engine/src/world'
import { frameIndex } from '../../../engine/src/shot'
import { download, readFile } from '../host/files'
import boreal from '../../../../examples/studio/works/01-boreal.ts?raw'
import initialSignal from '../../../cli/examples/gravity.signals.yaml?raw'
import { inspectDeclaration } from '../model/declaration'
import { inspectSignals, connectionState, replaceSignalInput } from '../model/signals'
import { Button } from './controls'
import { PanelBody } from './PanelBody'
import type { ToolProps } from './Properties'

type Source = RefObject<HTMLTextAreaElement | null>
function jump(ref: Source, where: Diagnostic) {
  const el = ref.current
  if (!el) return
  // Diagnostic offsets include the original CRLF. Textarea.value uses LF.
  const index = indexLines(el.value)
  const start = offsetFor(index, where.start) ?? where.start.offset
  const end = offsetFor(index, where.end) ?? where.end.offset
  el.focus({ preventScroll: true })
  el.setSelectionRange(start, end)
  el.scrollTop = Math.max(
    0,
    (where.start.line - 1) * parseFloat(getComputedStyle(el).lineHeight) - el.clientHeight * 0.35,
  )
}
export function Problem({ where, area }: { where: Diagnostic; area: Source }) {
  return (
    <button className="diagnostic" aria-label="진단 위치 열기" onClick={() => jump(area, where)}>
      <b>
        {where.code} · {where.start.line}행 {where.start.column}열
      </b>
      <code>{where.path.join('.')}</code>
      {where.message && <span>{where.message.slice(0, 180)}</span>}
    </button>
  )
}

export function Declaration({ editor, id }: ToolProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const open = useRef<HTMLInputElement>(null)
  const draft = editor.sources.get(id)
  const last = editor.textViews.get(id)?.current
  const [mode, choose] = useState<'json' | 'yaml' | 'ts'>(
    last === 'ts' ? 'ts' : (draft?.format ?? (last === 'yaml' ? 'yaml' : 'json')),
  )
  const { game } = editor
  const readonly = mode === 'ts'
  const original = editor.original
  const text = useMemo(
    () =>
      readonly
        ? (original?.text ?? boreal)
        : (draft?.text ??
          (mode === 'json' ? serializeWorld(game.world) : stringify(game.world, { lineWidth: 0 }))),
    [mode, draft, game, readonly, original],
  )
  const inspection = useMemo(
    () => (draft && !readonly ? inspectDeclaration(game, draft) : undefined),
    [game, draft, readonly],
  )
  const problem = inspection?.where
  const model = inspection?.model
  const [preview, inspect] = useState<{ draft: SourceDraft; source: unknown }>()
  async function read(file: File) {
    try {
      const input = await editor.instances.read(id, () => readFile(file))
      if (!input) return
      const { text, name } = input
      const format = /\.ya?ml$/i.test(name) ? 'yaml' : 'json'
      if (
        !editor.workspace.objects.some((t) => t.id === id) ||
        editor.renderer(id) !== 'declaration' ||
        editor.sources.has(id)
      )
        return
      choose(format)
      editor.text(id, format, text)
    } catch (error) {
      editor.report(error)
    }
  }
  return (
    <div className="source-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          formats: (
            <div className="row toolbar">
              {(
                [
                  ['json', 'JSON 사본'],
                  ['yaml', 'YAML 사본'],
                  ['ts', original ? '파일 원본' : 'TypeScript 원본'],
                ] as const
              ).map(([format, label]) => (
                <button
                  key={format}
                  aria-label={label}
                  aria-pressed={format === mode}
                  disabled={!!draft && format !== 'ts' && draft.format !== format}
                  onClick={() => choose(format)}
                >
                  {label.split(' ')[0]}
                </button>
              ))}
              <input
                type="file"
                ref={open}
                hidden
                aria-label="월드 사본 파일"
                accept=".json,.yaml,.yml"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void read(file)
                  e.currentTarget.value = ''
                }}
              />
              <Button
                icon={FolderOpen}
                label="월드 사본 열기 또는 모델 원본 검사"
                disabled={!!draft}
                onClick={() => open.current?.click()}
              />
            </div>
          ),
          document: (
            <>
              <small className="source-title">
                {readonly
                  ? (original?.name ?? 'works/01-boreal.ts') + ' · 읽기 전용'
                  : model
                    ? inspection?.editable
                      ? '모델 원본'
                      : '모델 원본 · 검사 전용'
                    : game.world.name +
                      ' · ' +
                      (draft ? '초안 v' + draft.revision : '사본 v' + game.revision)}
                {draft && inspection?.editable && (
                  <Button
                    icon={Box}
                    label="모델 3D 편집"
                    textOnly
                    text="3D 편집"
                    onClick={() => inspect({ draft, source: inspection.editable })}
                  />
                )}
              </small>
              {preview && (
                <ModelInspector
                  scope={id}
                  source={preview.source}
                  format={preview.draft.format}
                  close={() => inspect(undefined)}
                  apply={(next) => {
                    if (editor.sources.get(id) !== preview.draft || editor.busy) return false
                    editor.text(id, preview.draft.format, next)
                    return editor.sources.get(id)?.text === next
                  }}
                />
              )}
            </>
          ),
          source: (
            <>
              <SourceArea
                {...{ editor, id, area }}
                buffer={mode}
                label={model ? '모델 선언' : '월드 선언'}
                value={text}
                readOnly={readonly}
                problem={problem?.start.line}
                change={(value) => {
                  if (mode !== 'ts') editor.text(id, mode, value)
                }}
              />
              {problem && <Problem where={problem} area={area} />}
              {!readonly && (
                <div className="actions">
                  <small>
                    {inspection?.error
                      ? '검사 실패'
                      : model
                        ? '모델 검사 통과'
                        : draft
                          ? '적용 가능'
                          : '현재 월드'}
                  </small>
                  <Button
                    label="선언 취소"
                    icon={RotateCcw}
                    disabled={!draft}
                    onClick={() => editor.discard(id)}
                  />
                  <Button
                    className="primary"
                    icon={Check}
                    label="선언 적용"
                    textOnly
                    text="선언 적용"
                    disabled={!draft || editor.busy || !!inspection?.error || model}
                    onClick={() => void editor.commitText(id)}
                  />
                </div>
              )}
            </>
          ),
        }}
      />
    </div>
  )
}

export function Signals({ editor, id, scene }: ToolProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [expanded, expand] = useState<number>()
  const [limit, more] = useState(32)
  const draft = editor.sources.get(id)
  const text = draft?.text ?? editor.signalSources.get(id) ?? initialSignal
  const { source, result, links } = useMemo(() => inspectSignals(text), [text])
  const where = !result.ok ? source.diagnose(result.error)[0] : undefined
  const find = (path: SourcePath) => jump(area, source.diagnose(issue('source.position', { path }))[0])
  const state = useMemo(
    () => (result.ok ? connectionState(editor.game.world, result.value.game.ir) : 'invalid'),
    [result, editor.game.world],
  )
  const present = state === 'installed'
  const value = (target: string) => {
    const [entity, component, ...path] = target.split('.')
    try {
      return scene.runtime.read({ kind: 'ref', entity, component, ...(path.length && { path }) })
    } catch {
      return undefined
    }
  }
  async function open(file: File) {
    try {
      const data = await editor.instances.read(id, () => readFile(file))
      if (!data) return
      if (
        !editor.workspace.objects.some((t) => t.id === id) ||
        editor.renderer(id) !== 'signals' ||
        editor.sources.has(id)
      )
        return
      editor.text(id, 'yaml', data.text)
      expand(undefined)
      more(32)
    } catch (error) {
      editor.report(error)
    }
  }
  return (
    <div className="source-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          connections: (
            <div className="signals">
              <div className="caption-row">
                <strong>생산자</strong>
                <span>소비자</span>
                <small>{present ? '실행 값' : '선언 단위'}</small>
              </div>
              {links.slice(0, limit).map(({ index, inputs, target, steps, invalid }) => {
                const v = present ? value(target.name) : undefined
                const show = expanded === index
                return (
                  <section key={index} className={invalid ? 'invalid-link' : ''}>
                    <div className="connection">
                      <div>
                        {inputs.map((port, i) => (
                          <button
                            key={i}
                            aria-label={'생산자 ' + port.name}
                            title={port.name + ' · ' + port.unit}
                            onClick={() => find([...port.path, 'ref', 'component'])}
                          >
                            {port.name}
                          </button>
                        ))}
                      </div>
                      <button
                        className="inspect-link"
                        aria-expanded={show}
                        aria-label={target.name + ' 연결 과정'}
                        title="연결 과정과 단위"
                        onClick={() => expand(show ? undefined : index)}
                      >
                        <ArrowRight />
                      </button>
                      <button
                        aria-label={'소비자 ' + target.name}
                        title={target.name + ' · ' + target.unit}
                        onClick={() => find([...target.path, 'ref', 'component'])}
                      >
                        {target.name}
                      </button>
                      <output>
                        {v !== undefined ? String(v) + ' ' : ''}
                        {target.unit}
                      </output>
                    </div>
                    {show && (
                      <div className="port-details">
                        {links.length > 1 && (
                          <label className="source-switch">
                            입력 교체
                            <select
                              aria-label={target.name + ' 입력 교체'}
                              value={index}
                              onChange={(event) => {
                                const result = replaceSignalInput(
                                  text,
                                  index,
                                  Number(event.target.value),
                                )
                                if (result.ok) editor.text(id, 'yaml', result.value)
                                else editor.report(new EngineFault(result.error))
                              }}
                            >
                              {links.map((link) => (
                                <option key={link.index} value={link.index}>
                                  {link.inputs[0].name} · {link.inputs[0].unit} · {link.inputs[0].clock}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {[...inputs, target].map((port, i) => (
                          <div key={i}>
                            <button
                              aria-label={port.name + ' 정의'}
                              disabled={!port.definition}
                              onClick={() => port.definition && find(port.definition)}
                            >
                              {port.name}
                            </button>
                            <button
                              aria-label={port.name + ' 단위'}
                              onClick={() => find([...port.path, 'range', 'unit'])}
                            >
                              {port.unit}
                            </button>
                            <button
                              aria-label={port.name + ' 시계'}
                              onClick={() => find([...port.path, 'clock'])}
                            >
                              {port.clock}
                            </button>
                          </div>
                        ))}
                        <div>
                          {steps.map((step, i) => (
                            <button key={i} onClick={() => find(step.path)}>
                              {i + 1} · {step.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                )
              })}
              {links.length > limit && (
                <button onClick={() => more(limit + 32)}>연결 더 보기 ({links.length - limit})</button>
              )}
              {where && !links.length && <small>원본의 형식을 확인하세요.</small>}
              {state === 'collision' && (
                <small className="error">
                  같은 ID를 사용하는 다른 규칙이 있습니다. 적용된 선언과 비교하세요.
                </small>
              )}
            </div>
          ),
          file: (
            <div className="source-title signal-file">
              <small>신호 선언 · YAML{draft ? ' · 초안 v' + draft.revision : ''}</small>
              <input
                type="file"
                aria-label="신호 파일"
                hidden
                ref={input}
                accept=".yaml,.yml"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void open(file)
                  e.currentTarget.value = ''
                }}
              />
              <Button
                icon={FolderOpen}
                label="신호 파일 열기"
                disabled={!!draft}
                onClick={() => input.current?.click()}
              />
              <Button
                icon={Download}
                label="신호 파일 저장"
                onClick={() => download(new Blob([text], { type: 'text/yaml' }), id + '.signals.yaml')}
              />
            </div>
          ),
          source: (
            <>
              <SourceArea
                {...{ editor, id, area }}
                buffer="signal"
                label="신호 YAML"
                value={text}
                problem={where?.start.line}
                change={(value) => editor.text(id, 'yaml', value)}
              />
              {where && <Problem where={where} area={area} />}
              <div className="actions">
                {present ? (
                  <Button
                    label="1초에서 확인"
                    textOnly
                    text="1초에서 확인"
                    icon={Timer}
                    onClick={() => scene.seek(frameIndex(1))}
                  />
                ) : (
                  <small>월드에 규칙 추가</small>
                )}
                <Button
                  label="신호 취소"
                  icon={RotateCcw}
                  disabled={!draft}
                  onClick={() => editor.discard(id)}
                />
                <Button
                  label="게임에 연결"
                  textOnly
                  text={present ? '연결됨' : '게임에 연결'}
                  icon={Link2}
                  className="primary"
                  disabled={editor.busy || state !== 'new'}
                  onClick={() => void editor.connect(id, initialSignal)}
                />
              </div>
            </>
          ),
        }}
      />
    </div>
  )
}
