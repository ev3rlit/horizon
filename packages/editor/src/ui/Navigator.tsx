import { useState } from 'react'
import { Bookmark, BookmarkPlus, Crosshair, Link2, Trash2, ScanSearch } from 'lucide-react'
import type { Editor } from '../model/editor'
import { allSheets, deckOf } from '../model/canvases'
import { refs, type Canvas, type Pair } from '../model/workspace'
import { canvasBounds, centerOn, verticalScale, type Navigation, type PlaneItem } from '../model/spatial'
import type { Navigate } from './Layout'
import { Button, Modal } from './controls'

type Props = {
  editor: Editor
  nav: Navigation
  size: Pair
  navigate: Navigate
  title: (id: string) => string
  reveal: (id: string) => void
}
export function Navigator({
  editor,
  nav,
  title,
  reveal,
  navigate,
  close,
}: { close: () => void } & Props) {
  const [query, queryText] = useState('')
  const { objects } = editor.workspace
  const pages = allSheets(deckOf(editor))
  const names = new Map(
    pages.flatMap((page) => refs(page.layout).map((id) => [id, page.title] as const)),
  )
  const filtered = objects.filter((t) =>
    (title(t.id) + ' ' + t.id + ' ' + editor.kind(t.id) + ' ' + names.get(t.id))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const link = (from: string, to: string, label: string) =>
    editor.annotate({ kind: 'explain', from, to, label })
  return (
    <Modal title="작업 공간 탐색" close={close}>
      <div className="modal-content navigator">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (filtered.length) reveal(filtered[0].id)
          }}
        >
          <input
            type="search"
            aria-label="도구 찾기"
            placeholder="캔버스, 도구 이름 또는 ID"
            autoFocus
            value={query}
            onChange={(e) => queryText(e.target.value)}
          />
          <Button icon={ScanSearch} label="첫 결과로 이동" disabled={!filtered.length} type="submit" />
        </form>
        <div className="results">
          {filtered.map((t) => (
            <button key={t.id} onClick={() => reveal(t.id)}>
              <Crosshair />
              {pages.length > 1 && <small>{names.get(t.id)}</small>}
              {title(t.id)}
              <code>{t.id}</code>
            </button>
          ))}
          {!filtered.length && <p>일치하는 도구가 없습니다.</p>}
        </div>
        <h3>공간 북마크</h3>
        {editor.notes.bookmarks
          .filter((b) => (b.canvas ?? 'canvas-1') === editor.activeTab.id)
          .map((b) => (
            <div className="row" key={b.name}>
              <Button
                icon={Bookmark}
                text={b.name}
                label={b.name + ' 이동'}
                onClick={() => {
                  navigate({ x: b.x, y: b.y, scale: b.scale, scaleY: b.scaleY })
                  close()
                }}
              />
              <Button
                icon={Trash2}
                label={b.name + ' 삭제'}
                onClick={() =>
                  editor.annotate({ kind: 'forget', name: b.name, canvas: editor.activeTab.id })
                }
              />
            </div>
          ))}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const name = String(data.get('name')).trim()
            if (!name) return
            if (
              editor.annotate({
                kind: 'bookmark',
                spot: {
                  name,
                  ...nav,
                  ...(editor.activeTab.id !== 'canvas-1' && { canvas: editor.activeTab.id }),
                },
              }).ok
            )
              e.currentTarget.reset()
          }}
        >
          <input
            name="name"
            placeholder="현재 위치 이름"
            aria-label="북마크 이름"
            required
            maxLength={96}
          />
          <Button icon={BookmarkPlus} label="현재 위치 저장" text="저장" type="submit" />
        </form>
        {objects.length > 1 && (
          <>
            <h3>설명선</h3>
            {editor.notes.links.map((l) => (
              <div className="row" key={l.from + '/' + l.to}>
                <span>
                  {l.from} → {l.to} · {l.label}
                </span>
                <Button
                  icon={Trash2}
                  label={l.label + ' 지우기'}
                  onClick={() => editor.annotate({ kind: 'unlink', from: l.from, to: l.to })}
                />
              </div>
            ))}
            <form
              className="explain"
              onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                if (link(String(data.get('from')), String(data.get('to')), String(data.get('label'))).ok)
                  e.currentTarget.reset()
              }}
            >
              {['from', 'to'].map((name, i) => (
                <select
                  key={name}
                  name={name}
                  aria-label={i ? '설명선 끝' : '설명선 시작'}
                  defaultValue={objects[i].id}
                >
                  {objects.map((t) => (
                    <option key={t.id} value={t.id}>
                      {title(t.id)}
                    </option>
                  ))}
                </select>
              ))}
              <input
                name="label"
                placeholder="관계 설명"
                aria-label="관계 설명"
                maxLength={96}
                required
              />
              <Button icon={Link2} type="submit" text="연결" label="설명선 연결" />
            </form>
            <small>설명선은 작업 공간에만 저장됩니다. 게임 규칙은 그대로 유지됩니다.</small>
          </>
        )}
        {editor.error && <p className="error">{editor.error.message}</p>}
      </div>
    </Modal>
  )
}

export function MiniMap({
  nav,
  size,
  title,
  navigate,
  reveal,
  board,
  items = [],
}: Props & { board: Canvas; items?: readonly PlaneItem[] }) {
  const current = {
    position: [-nav.x / nav.scale, -nav.y / verticalScale(nav)] as Pair,
    size: [size[0] / nav.scale, size[1] / verticalScale(nav)] as Pair,
  }
  const area = canvasBounds({
    kind: 'canvas',
    children: [...board.children, ...items, current],
  })
  const k = Math.min(172 / area.width, 100 / area.height)
  const rect = ({ position, size }: { position: Pair; size: Pair }) => ({
    x: 8 + (position[0] - area.left) * k,
    y: 8 + (position[1] - area.top) * k,
    width: Math.max(4, size[0] * k),
    height: Math.max(4, size[1] * k),
  })
  return (
    <svg
      className="minimap"
      role="group"
      aria-label="미니맵"
      viewBox="0 0 188 116"
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
          e.currentTarget.getScreenCTM()!.inverse(),
        )
        navigate({
          ...nav,
          x: size[0] / 2 - (area.left + (point.x - 8) / k) * nav.scale,
          y: size[1] / 2 - (area.top + (point.y - 8) / k) * verticalScale(nav),
        })
      }}
    >
      {board.children.map((t, i) => {
        const names = refs(t.content),
          name = names.map(title).join(' + ')
        return (
          <rect
            key={i}
            rx={2}
            {...rect(t)}
            tabIndex={0}
            aria-label={name + ' 위치'}
            role="button"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                reveal(names[0])
              }
            }}
            onClick={() => navigate(centerOn(t, size))}
          >
            <title>{name}</title>
          </rect>
        )
      })}
      {items.map((t) => (
        <rect
          key={'item/' + t.id}
          className="mini-object"
          rx={2}
          {...rect(t)}
          onClick={() => navigate(centerOn(t, size))}
        >
          <title>{t.label}</title>
        </rect>
      ))}
      <rect className="extent" rx="1" {...rect(current)} />
    </svg>
  )
}
