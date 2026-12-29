import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** A fixed-height result window shared by the canvas picker and the library. */
export function MaterialList<T>({
  items,
  rowHeight,
  active,
  children,
  className,
  id,
  reset,
}: {
  items: readonly T[]
  rowHeight: number
  active?: number
  children: (item: T, index: number) => ReactNode
  className: string
  id?: string
  reset: string
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [offset, scroll] = useState(0)
  const [size, resize] = useState(400)
  useLayoutEffect(() => {
    const el = viewport.current!
    const observer = new ResizeObserver(() => resize(el.clientHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    viewport.current!.scrollTop = 0
    scroll(0)
  }, [reset])
  useLayoutEffect(() => {
    if (active === undefined) return
    const el = viewport.current!
    const y = active * rowHeight
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = y + rowHeight - el.clientHeight
    scroll(el.scrollTop)
  }, [active, rowHeight, reset])
  const from = Math.max(0, Math.floor(offset / rowHeight) - 2)
  const to = Math.min(items.length, Math.ceil((offset + size) / rowHeight) + 2)
  return (
    <div
      id={id}
      ref={viewport}
      className={className}
      onScroll={(e) => scroll(e.currentTarget.scrollTop)}
    >
      <div aria-hidden style={{ height: from * rowHeight, flexShrink: 0 }} />
      {items.slice(from, to).map((item, i) => children(item, from + i))}
      <div aria-hidden style={{ height: (items.length - to) * rowHeight, flexShrink: 0 }} />
    </div>
  )
}
