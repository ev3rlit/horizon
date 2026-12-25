import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, FileUp, RotateCcw, SlidersHorizontal } from 'lucide-react'
import type { SourceSpan } from '../../../packages/engine/src/authoring'
import type { Inspector } from '../../../packages/engine/src/inspection'
import type { DeclarationText } from '../../../packages/engine/src/review'
import { draft, limit, saveDraft, selectionOffsets } from './declaration-file'
import { reviewRows, type RowReport } from './inspect-rows'
import { reviewInspector } from './review-task'

const verbs = { add: '추가', replace: '교체', remove: '삭제' }
type Problem = { message: string; where?: SourceSpan }
type Props = { label: string; input: unknown; base: Inspector; tools: Map<string, DeclarationText> }

export function ReadoutPanel({ label, input, base, tools }: Props) {
  // The built-in is tiny and known. File and editor input always go to the
  // cancellable worker, including a tool restored for a different surface.
  const original = useMemo(() => {
    const tool = {
      name: base.id + '.inspector.json',
      format: 'json' as const,
      text: JSON.stringify(base, null, 2) + '\n',
    }
    return { tool, report: reviewRows({ tool, input }) }
  }, [base, input])
  const [applied, commit] = useState<{ tool: DeclarationText; report: RowReport }>()
  const [doc, edit] = useState(original.tool as DeclarationText)
  const [problem, fail] = useState<Problem>()
  const [busy, wait] = useState(false)
  const active = useRef<AbortController | null>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const { tool, report } = applied ?? original
  const dirty = tool.text !== doc.text || tool.format !== doc.format
  function cancel() {
    active.current?.abort()
    active.current = null
    wait(false)
    fail(undefined)
  }
  function reset() {
    cancel()
    tools.delete(base.id)
    commit(undefined)
    edit(original.tool)
  }
  async function apply(next: DeclarationText | File) {
    cancel()
    const request = new AbortController()
    active.current = request
    wait(true)
    try {
      const file = next instanceof File ? await draft(next) : next
      if (request.signal.aborted) return
      edit(file)
      if (new Blob([file.text]).size > limit) {
        fail({ message: '검사 도구 크기는 4 MiB 이하여야 합니다.' })
        return
      }
      const reply = await reviewInspector({ tool: file, input }, request.signal)
      if (request.signal.aborted) return
      if (!reply.ok) return fail({ message: reply.error.code })
      const result = reply.value
      if (!result.ok) return fail({ message: result.error.code, where: result.locations[0] })
      tools.set(base.id, file)
      commit({ tool: file, report: result })
    } catch (error) {
      if (!request.signal.aborted)
        fail({ message: error instanceof Error ? error.message : '파일을 읽지 못했습니다.' })
    } finally {
      if (active.current === request) {
        active.current = null
        wait(false)
      }
    }
  }
  useEffect(() => {
    const saved = tools.get(base.id)
    if (saved) void apply(saved)
    return () => active.current?.abort()
  }, [input, base, tools])
  function reveal(where: SourceSpan) {
    const text = editor.current!
    text.focus({ preventScroll: true })
    const { start, end } = selectionOffsets(doc.text, where)
    text.setSelectionRange(start, end)
    text.scrollTop = Math.max(0, (where.start.line - 2) * 20)
    text.scrollLeft = Math.max(0, (where.start.column - 1) * 7 - text.clientWidth * 0.25)
    // Clicking an edit can put the source entirely above a compact report.
    text.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  }
  if (!report.ok) return <p role="alert">{report.error.code}</p>
  return (
    <div className="readout-report">
      <dl>
        <dt>선언</dt>
        <dd>{label}</dd>
        {report.values.map((row) => (
          <Fragment key={row.id}>
            <dt>{row.label}</dt>
            <dd data-readout={row.id}>{row.value}</dd>
          </Fragment>
        ))}
      </dl>
      <details
        data-inspector-tool
        className="readout-tool"
        onKeyDown={(event) => {
          event.stopPropagation()
          if (!(event.ctrlKey || event.metaKey)) return
          if (event.key === 'Enter' || event.code === 'KeyS' || event.code === 'KeyO') {
            event.preventDefault()
            if (event.key === 'Enter') void apply(doc)
            else if (event.code === 'KeyS') saveDraft(doc)
            else upload.current?.click()
          }
        }}
        onDrop={(event) => {
          event.stopPropagation()
          event.preventDefault()
          const file = event.dataTransfer.files[0]
          if (file) void apply(file)
        }}
      >
        <summary>
          <SlidersHorizontal size={15} /> 검사 도구 <span>{report.id}</span>
        </summary>
        <div className="readout-actions">
          <input
            hidden
            type="file"
            aria-label="검사 도구 파일"
            ref={upload}
            accept=".json,.yaml,.yml"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.currentTarget.value = ''
              if (file) void apply(file)
            }}
          />
          <button aria-label="도구 열기" onClick={() => upload.current?.click()}>
            <FileUp /> 열기
          </button>
          <button aria-label="도구 저장" title="도구 원문 저장" onClick={() => saveDraft(doc)}>
            <ArrowDownToLine /> 저장
          </button>
          <button aria-label="기본값 복원" title="기본 검사 도구 복원" onClick={reset}>
            <RotateCcw /> 복원
          </button>
        </div>
        <div className="readout-file">
          <span title={doc.name}>{doc.name}</span>
          <strong>{doc.format.toUpperCase()}</strong>
        </div>
        <textarea
          ref={editor}
          aria-label="검사 도구 원문"
          value={doc.text}
          spellCheck={false}
          wrap="off"
          onChange={(e) => {
            cancel()
            edit({ ...doc, text: e.currentTarget.value })
          }}
        />
        <div className="readout-apply">
          <span aria-live="polite">
            {busy ? '검사 중' : dirty ? '변경 미적용' : report.values.length + '개 항목'}
          </span>
          <button disabled={busy} onClick={() => void apply(doc)}>
            도구 적용
          </button>
        </div>
        {problem && (
          <div className="readout-problem" role="alert">
            {problem.message}
            {problem.where && <button onClick={() => reveal(problem.where!)}>오류 위치</button>}
          </div>
        )}
        {!dirty && (
          <ol aria-label="검사 도구 변경 이력">
            {report.steps.map(({ kind, id, source, previous }, index) => (
              <li key={index}>
                <button aria-label={id + ' ' + verbs[kind] + ' 위치'} onClick={() => reveal(source)}>
                  <span>{verbs[kind]}</span> {id} <small>{source.start.line}행</small>
                </button>
                {previous && (
                  <button aria-label={id + ' 이전 정의'} onClick={() => reveal(previous)}>
                    이전 정의
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
      </details>
    </div>
  )
}
