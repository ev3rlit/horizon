import { useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { Editor } from '../model/editor'
import { indexLines, offsetAt, pointAt, windowLines, type TextView } from '../model/reading'

type Props = {
  editor: Editor
  id: string
  buffer: string
  area: RefObject<HTMLTextAreaElement | null>
  label: string
  value: string
  readOnly?: boolean
  problem?: number
  change: (value: string) => void
}
const step = 20
export function SourceArea({
  editor,
  id,
  buffer,
  area,
  label,
  value,
  readOnly,
  problem,
  change,
}: Props) {
  const index = useMemo(() => indexLines(value), [value])
  const [view, show] = useState({ top: 0, height: 200, caret: 0 })
  const [address, ask] = useState<string>()
  const point = pointAt(index, view.caret)
  const window = windowLines(index, view.top, view.height, step)
  useLayoutEffect(() => {
    const el = area.current!
    const memory: TextView = editor.textViews.get(id) ?? { current: buffer, positions: new Map() }
    memory.current = buffer
    editor.textViews.set(id, memory)
    const saved = memory.positions.get(buffer)
    if (saved) {
      el.setSelectionRange(saved.start, saved.end, saved.direction)
      el.scrollTop = saved.top
      el.scrollLeft = saved.left
    } else {
      el.setSelectionRange(0, 0)
      el.scrollTop = el.scrollLeft = 0
    }
    const sync = () => {
      if (!el.isConnected) return
      const {
        scrollTop: top,
        scrollLeft: left,
        selectionStart: start,
        selectionEnd: end,
        selectionDirection: direction,
        clientHeight: height,
      } = el
      memory.positions.set(buffer, { top, left, start, end, direction })
      const caret = direction === 'backward' ? start : end
      show((state) =>
        state.top === top && state.height === height && state.caret === caret
          ? state
          : { top, height, caret },
      )
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    // React owns the input event. Updating the gutter in a native input
    // listener can restore the old controlled value before onChange runs.
    const events = ['scroll', 'selectionchange', 'select']
    events.forEach((type) => el.addEventListener(type, sync))
    return () => {
      observer.disconnect()
      events.forEach((type) => el.removeEventListener(type, sync))
    }
  }, [area, editor, id, buffer])
  const enter = () => ask(point.line + ':' + point.column)
  const offset = address === undefined ? undefined : offsetAt(index, address)
  function finish(at?: number) {
    ask(undefined)
    const input = area.current!
    input.focus({ preventScroll: true })
    if (at !== undefined) {
      input.setSelectionRange(at, at)
      input.scrollTop = Math.max(0, (pointAt(index, at).line - 1) * step - input.clientHeight * 0.35)
    }
  }
  return (
    <div className="source-editor">
      <div className="source-lines" aria-hidden>
        <div style={{ transform: 'translateY(' + ((window.first - 1) * step - view.top) + 'px)' }}>
          {Array.from({ length: Math.max(0, window.last - window.first + 1) }, (_, i) => {
            const n = window.first + i
            return (
              <span
                data-line={n}
                key={n}
                className={problem === n ? 'problem' : point.line === n ? 'current' : ''}
              >
                {n}
              </span>
            )
          })}
        </div>
      </div>
      <textarea
        aria-label={label}
        wrap="off"
        spellCheck={false}
        ref={area}
        value={value}
        readOnly={readOnly}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.code === 'KeyG' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.stopPropagation()
            enter()
          }
        }}
      />
      <div className="source-status">
        {address === undefined ? (
          <button type="button" aria-label="줄로 이동" title="줄로 이동 · Ctrl / ⌘ + G" onClick={enter}>
            {point.line}행 {point.column}열
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (offset !== undefined) finish(offset)
            }}
          >
            <input
              autoFocus
              onFocus={(e) => e.target.select()}
              value={address}
              onChange={(e) => ask(e.target.value)}
              aria-label="이동할 줄과 열"
              placeholder="행:열"
              aria-invalid={offset === undefined}
              onBlur={() => ask(undefined)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  e.preventDefault()
                  finish()
                }
              }}
            />
            <small>{offset === undefined ? '범위 확인' : 'Enter'}</small>
          </form>
        )}
        <span>{index.starts.length.toLocaleString('ko-KR')}줄</span>
      </div>
    </div>
  )
}
