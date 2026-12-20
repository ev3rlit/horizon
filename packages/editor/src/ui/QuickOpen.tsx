import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Box, Grid2x2, PanelTopOpen, Search, ChevronRight } from 'lucide-react'
import type { Editor } from '../model/editor'
import type { GroupView } from '../model/canvases'
import { quickChoices, type Jump } from '../model/palette'
import { Modal } from './controls'

const icons = { tab: Grid2x2, tool: Box, command: ChevronRight, open: PanelTopOpen }
export function QuickOpen({
  editor,
  title,
  initial,
  choose,
  close,
  view,
}: {
  editor: Editor
  view: GroupView
  title: (id: string) => string
  initial: string
  choose: (action: Jump, side: boolean) => void
  close: () => void
}) {
  const [query, search] = useState(initial)
  const [index, highlight] = useState(0)
  const box = useRef<HTMLInputElement>(null)
  const uid = useId()
  const entries = quickChoices(editor, query, title, (id) => editor.hasPending(id), view)
  const active = entries[index]
  const command = query.trimStart().startsWith('>')
  const change = (next: string) => {
    search(next)
    highlight(0)
  }
  useLayoutEffect(() => {
    box.current?.focus()
  }, [])
  useLayoutEffect(() => {
    document.getElementById(uid + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [uid, index, query])
  return (
    <Modal title="탭과 명령 찾기" close={close}>
      <div className="quick-switch">
        <div className="quick-query">
          <Search />
          <input
            ref={box}
            value={query}
            placeholder="탭 또는 도구 이름 · > 명령"
            autoComplete="off"
            role="combobox"
            aria-label="탭과 명령 검색"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls={uid}
            aria-activedescendant={active ? uid + '-' + index : undefined}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              const count = entries.length
              if (e.key === 'ArrowDown' && count) highlight((index + 1) % count)
              else if (e.key === 'ArrowUp' && count) highlight((index + count - 1) % count)
              else if (e.key === 'Enter' && active) choose(active.action, e.shiftKey)
              else if (e.key === 'Escape') close()
              else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyP') change(e.shiftKey ? '>' : '')
              else return
              e.stopPropagation()
              e.preventDefault()
            }}
          />
          <button
            type="button"
            aria-label={command ? '탭 찾기' : '명령 찾기'}
            onClick={() => {
              change(command ? '' : '>')
              box.current?.focus()
            }}
          >
            {command ? '탭' : '명령'}
          </button>
        </div>
        <div className="quick-list" id={uid} role="listbox" aria-label="검색 결과">
          {entries.map(({ action, title, detail, hint, pending }, i) => {
            const Icon = icons[action.kind]
            return (
              <button
                key={i}
                id={uid + '-' + i}
                role="option"
                aria-selected={index === i}
                tabIndex={-1}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse' && (e.movementY || e.movementX)) highlight(i)
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => choose(action, e.shiftKey)}
              >
                <Icon />
                <strong>{title}</strong>
                {pending && <small className="unsaved">미확정</small>}
                <small>{detail}</small>
                {hint && <kbd>{hint}</kbd>}
              </button>
            )
          })}
          {!entries.length && <p>일치하는 항목이 없습니다.</p>}
        </div>
        <div className="quick-help">
          <span>↑ ↓ 선택</span>
          <span>Enter {command ? '실행' : '이동'}</span>
          {active?.action.kind === 'tab' && <span>Shift + Enter 오른쪽에 열기</span>}
          <span>Esc 닫기</span>
        </div>
      </div>
    </Modal>
  )
}
