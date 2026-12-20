import { useEffect, useRef, useState, type PointerEvent as Point } from 'react'
import { dockNames, dockZone, floatAt, floating, type Bounds } from '../model/docking'
import { describeTransfer } from './transfer'
import { scopeOf, type TabCommand } from '../model/canvases'
import type { Editor } from '../model/editor'
import type { Navigation } from '../model/spatial'
import { catalog } from '../model/registry'
import type { Workspace, WorkspaceChange } from '../model/workspace'

type Drag = {
  pointer: number
  id: string
  workspace: Workspace
  owner: HTMLElement
  panel: HTMLElement
  page: string
}
type Hint = { rect: Bounds; label: string } & ({ changes: WorkspaceChange[] } | { command: TabCommand })
function destination(
  editor: Editor,
  d: Drag,
  e: Point<HTMLElement>,
  nav: Navigation,
  snap: boolean,
): Hint | undefined {
  const { clientX: x, clientY: y } = e
  const frame = d.panel.getBoundingClientRect()
  const main = d.owner.getBoundingClientRect()
  const position = (rect: Bounds) => ({
    ...rect,
    left: rect.left + frame.x - main.x,
    top: rect.top + frame.y - main.y,
  })
  if (editor.workspace !== d.workspace) return
  const hit = document.elementFromPoint(x, y)
  const target = hit?.closest<HTMLElement>('[data-tool]')
  const { id } = d
  const strip = hit?.closest<HTMLElement>('.canvas-strip')
  const sheet = hit?.closest<HTMLElement>('[data-sheet]')
  const other = hit?.closest<HTMLElement>('[data-page]')?.dataset.page
  if (strip || (other && other !== d.page)) {
    const to = strip ? (sheet?.dataset.sheet === d.page ? undefined : sheet?.dataset.sheet) : other
    const box = (
      sheet ??
      strip ??
      target ??
      hit!.closest<HTMLElement>('[data-page]')!
    ).getBoundingClientRect()
    const bounds = {
      left: box.left - main.left,
      top: box.top - main.top,
      width: box.width,
      height: box.height,
    }
    const zone = target && to ? dockZone(bounds, x - main.left, y - main.top) : undefined
    const dock = zone && target ? { to: target.dataset.tool!, side: zone.side } : undefined
    const { command, binding } = describeTransfer(editor, id, to, dock)
    const label = zone ? dockNames[zone.side] + '에 도킹' : to ? '탭에 넣기' : '새 도구 탭'
    return { rect: zone?.rect ?? bounds, label: binding ? label + ' · ' + binding : label, command }
  }
  if (x < frame.x || x > frame.right || y < frame.y || y > frame.bottom) return
  if (target) {
    const to = target.dataset.tool!
    if (to === id) return
    const b = target.getBoundingClientRect()
    const { side, rect } = dockZone(
      { left: b.x - frame.x, top: b.y - frame.y, width: b.width, height: b.height },
      x - frame.x,
      y - frame.y,
    )
    return {
      rect: position(rect),
      label: dockNames[side] + '에 도킹',
      changes: [{ kind: 'dock', id, to, side }],
    }
  }
  const local = scopeOf(editor, d.page)
  const root = local.layout
  if (
    !('kind' in root) ||
    root.kind !== 'canvas' ||
    !hit?.matches('.page-layout > .board, .page-layout > .board > .plane')
  )
    return
  const size = catalog[editor.kind(id)].size
  const { position: point, rect } = floatAt(nav, size, x - frame.x, y - frame.y, snap && !e.altKey)
  return { rect: position(rect), label: '캔버스로 분리', changes: floating(local, id, size, point) }
}

// Capture once on the stable parent. Portals can move between slots without
// changing their React event ancestry. No layout command is sent on hover.
export function useDocking(
  editor: Editor,
  nav: Navigation,
  snap: boolean,
  enabled: boolean,
  frameTool: (id: string) => void,
) {
  const drag = useRef<Drag>(undefined)
  const [hint, show] = useState<Hint>()
  const cancel = () => {
    const d = drag.current
    if (!d) return
    drag.current = undefined
    if (d.owner.hasPointerCapture(d.pointer)) d.owner.releasePointerCapture(d.pointer)
    show(undefined)
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    }
  }, [])
  const track = (e: Point<HTMLElement>, end = false) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointer) return
    e.stopPropagation()
    const next = enabled ? destination(editor, d, e, nav, snap) : undefined
    if (!end) {
      show(next)
      return
    }
    cancel()
    if (!next) return
    if ('command' in next) {
      if (editor.tab(next.command).ok) frameTool(d.id)
    } else if (editor.layout(next.changes, d.page).ok && next.changes.at(-1)?.kind === 'float')
      frameTool(d.id)
  }
  const handlers = {
    onPointerDownCapture: (e: Point<HTMLElement>) => {
      if (!enabled || e.button !== 0 || !e.shiftKey || drag.current || !(e.target instanceof Element))
        return
      const handle = e.target.closest('[data-move]')?.closest<HTMLElement>('[data-tool]')
      const panel = handle?.closest<HTMLElement>('.page-layout')
      if (!handle || !panel) return
      e.stopPropagation()
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = {
        panel,
        page: editor.activeTab.id,
        owner: e.currentTarget,
        id: handle.dataset.tool!,
        pointer: e.pointerId,
        workspace: editor.workspace,
      }
    },
    onPointerMoveCapture: (e: Point<HTMLElement>) => track(e),
    onPointerUpCapture: (e: Point<HTMLElement>) => track(e, true),
    onLostPointerCapture: (e: Point<HTMLElement>) => {
      if (e.pointerId === drag.current?.pointer) cancel()
    },
    onPointerCancel: (e: Point<HTMLElement>) => {
      if (e.pointerId === drag.current?.pointer) cancel()
    },
  }
  return {
    handlers,
    overlay: hint && (
      <div className="dock-hint" style={hint.rect} role="status" aria-label="도킹 미리보기">
        <span>{hint.label}</span>
      </div>
    ),
  }
}
