import { useLayoutEffect, useRef, type DragEvent, type RefObject } from 'react'

// A stationary drag may scroll the tab strip without another dragover on
// the actual tab. Re-evaluate the insertion point on scroll and at drop time.
type Insertion = { over: string; side: 'before' | 'after' }
export function insertionAt(list: HTMLElement, x: number, y: number): Insertion | undefined {
  const tab = document.elementFromPoint(x, y)?.closest<HTMLElement>('.canvas-tab')
  if (!tab?.dataset.pageId || tab.parentElement !== list) return
  const bounds = tab.getBoundingClientRect()
  return { over: tab.dataset.pageId, side: x < bounds.x + bounds.width / 2 ? 'before' : 'after' }
}

export function useTabScroll(
  bar: RefObject<HTMLDivElement | null>,
  dragging: boolean,
  place: (slot: Insertion) => void,
) {
  const cursor = useRef<{ x: number; y: number }>(undefined)
  const frame = useRef<number>(undefined)
  const stop = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
    cursor.current = undefined
  }
  useLayoutEffect(() => stop, [dragging])
  const refresh = () => {
    const point = cursor.current
    const row = bar.current
    if (!point || !row) return
    const slot = insertionAt(row, point.x, point.y)
    if (slot) place(slot)
  }
  const over = (e: DragEvent<HTMLDivElement>) => {
    if (!dragging) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    cursor.current = { x: e.clientX, y: e.clientY }
    refresh()
    if (frame.current !== undefined) return
    let last = performance.now()
    function scroll(now: number) {
      frame.current = undefined
      const point = cursor.current
      const row = bar.current
      if (!row || !point) return
      const b = row.getBoundingClientRect()
      const edge = Math.min(52, b.width / 3)
      if (!edge || point.y < b.top || point.y > b.bottom || point.x < b.left || point.x > b.right) return
      const speed = Math.max(0, point.x - b.right + edge) - Math.max(0, b.left + edge - point.x)
      if (
        !speed ||
        (speed < 0 && row.scrollLeft <= 0) ||
        (speed > 0 && row.scrollLeft + row.clientWidth >= row.scrollWidth)
      )
        return
      row.scrollLeft +=
        Math.sign(speed) * Math.max(1, (Math.abs(speed) / edge) * Math.min(40, now - last) * 1.6)
      last = now
      frame.current = requestAnimationFrame(scroll)
    }
    frame.current = requestAnimationFrame(scroll)
  }
  // Moving quickly across child buttons can issue enter/leave pairs with no
  // intermediate dragover, including the last button at the edge.
  return {
    onDragEnter: over,
    onDragOver: over,
    onScroll: refresh,
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
        return
      stop()
    },
  }
}
