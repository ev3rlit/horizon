import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Picked } from './live'
import type { ProjectEdits } from './project-edits'
import type { ProjectSource } from '../../../packages/engine/src/modeling/project-source'

type Target = { file: string; path: (string | number)[] }
function target(source: ProjectSource, selected?: Picked): Target {
  const location = selected?.location
  // Nested output functions can live in a different module from the prototype.
  for (const span of [location?.output, location?.definition, location?.call]) {
    if (span?.file && source.span(span.file, span.source).ok)
      return { file: span.file, path: span.source }
  }
  const group = source.root.groups.find((g) => g.id === selected?.id)
  const p = group?.prototype
  if (p && typeof p === 'object' && 'call' in p && typeof p.call === 'string') {
    const [alias, name] = p.call.split('.')
    const file = source.resolve(source.entry, alias)
    if (file) return { file, path: ['functions', name] }
  }
  return { file: source.entry, path: ['values'] }
}

// Display the original byte-preserving source in its own document. A module
// and its new lock are one history entry. No user source executes as script.
export function ModuleEditor({
  edits,
  selected,
  close,
  applied,
}: {
  edits: ProjectEdits
  selected?: Picked
  close: () => void
  applied: () => void
}) {
  const [{ source, revision }] = useState(() => edits.state)
  const [origin] = useState(() => target(source, selected?.revision === revision ? selected : undefined))
  const [location, go] = useState(origin)
  const file = source.files.find((f) => f.path === location.file)!
  const [draft, setDraft] = useState(file.text)
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const dirty = draft !== file.text
  const span = source.span(file.path, location.path)
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    const el = editor.current!
    el.focus()
    const range = source.span(location.file, location.path)
    if (range.ok) {
      const { start, end } = range.value
      const offset = (n: number) => file.text.slice(0, n).replace(/\r\n/g, '\n').length
      el.setSelectionRange(offset(start.offset), offset(Math.min(start.offset + 60, end.offset)))
      el.scrollTop = Math.max(0, (start.line - 4) * 20)
    }
  }, [source, location, file])
  function open(next: Target) {
    if (dirty && !window.confirm('수정 중인 원본을 취소할까요?')) return
    go(next)
    setDraft(source.files.find((f) => f.path === next.file)!.text)
    report('')
  }
  function cancel() {
    if (!busy && (!dirty || window.confirm('수정 중인 원본을 취소할까요?'))) close()
  }
  async function apply() {
    setBusy(true)
    try {
      await edits.changeModule(file.path, draft, revision)
      applied()
    } catch (cause) {
      report(cause instanceof Error ? cause.message : '원본 형식을 확인하세요.')
      setBusy(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="tp-module"
      aria-label="모듈 원본 편집"
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
    >
      <header>
        <select
          aria-label="선언 파일"
          disabled={busy}
          value={file.path}
          onChange={(e) => open({ file: e.target.value, path: [] })}
        >
          {source.files.map((f) => (
            <option key={f.path}>{f.path}</option>
          ))}
        </select>
        {source.modules['tyre.json'] && (
          <button
            disabled={busy}
            onClick={() =>
              open({ file: 'tyre.json', path: ['functions', 'formTyre', 'let', 'stationCount'] })
            }
          >
            트레드 수
          </button>
        )}
        {source.modules['cab.json'] && (
          <button
            disabled={busy}
            onClick={() => open({ file: 'cab.json', path: ['functions', 'cabin', 'result', 'compose'] })}
          >
            앞유리
          </button>
        )}
        <button style={{ marginLeft: 'auto' }} disabled={busy} aria-label="원본 닫기" onClick={cancel}>
          <X />
        </button>
      </header>
      <p>
        {file.path === source.entry
          ? '프로젝트 입력은 슬라이더 또는 직접 입력으로 변경하세요.'
          : location.path.length
            ? location.path.join('.')
            : '모듈을 고치면 해당 모듈을 쓰는 모든 부품이 바뀝니다.'}
        {span.ok && location.path.length > 0 && ' · ' + span.value.start.line + '행'}
      </p>
      <textarea
        aria-label="선언 원본"
        spellCheck={false}
        wrap="off"
        ref={editor}
        value={draft}
        readOnly={busy || file.path === source.entry}
        onChange={(e) =>
          setDraft(file.text.includes('\r\n') ? e.target.value.replace(/\n/g, '\r\n') : e.target.value)
        }
      />
      <footer>
        <span role="alert">{error}</span>
        <button disabled={busy} onClick={cancel}>
          취소
        </button>
        <button className="tp-save" disabled={!dirty || busy} onClick={apply}>
          {busy ? '검사 중…' : '검사 후 적용'}
        </button>
      </footer>
    </dialog>
  )
}
