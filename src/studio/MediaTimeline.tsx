import { useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ticks } from '../engine/chrono/ticks'
import type { SourceSpan } from '../engine/authoring'

export type MediaActions = {
  seek(tick: number): void
  go(source: SourceSpan): void
}
export function MediaTimeline({
  time,
  duration,
  stops,
  seek,
}: {
  time: number
  duration: number
  stops: Iterable<number>
  seek: MediaActions['seek']
}) {
  // No frame-rate scale. Simultaneous events share one seek position but
  // each has its own source link in the list.
  const now = ticks(time)
  let before: number | undefined, after: number | undefined
  const add = (tick: number) => {
    if (tick < now && (before === undefined || before < tick)) before = tick
    if (tick > now && (after === undefined || after > tick)) after = tick
  }
  add(0)
  add(ticks(duration))
  for (const tick of stops) add(tick)
  return (
    <div className="media-time">
      <button
        type="button"
        aria-label="이전 시점"
        disabled={before === undefined}
        onClick={() => before !== undefined && seek(before)}
      >
        <ChevronLeft />
      </button>
      <div>
        <strong>{time}초</strong> / {duration}초
      </div>
      <button
        type="button"
        aria-label="다음 시점"
        disabled={after === undefined}
        onClick={() => after !== undefined && seek(after)}
      >
        <ChevronRight />
      </button>
    </div>
  )
}

const pageSize = 8
export function MediaRows<T>({
  items,
  current = 0,
  label,
  children,
}: {
  items: readonly T[]
  current?: number
  label: string
  children: (item: T, index: number) => ReactNode
}) {
  const [page, move] = useState(() => Math.floor(Math.max(0, current) / pageSize))
  const pages = Math.ceil(items.length / pageSize)
  const start = Math.min(page, pages - 1) * pageSize
  if (!items.length) return null
  return (
    <>
      <dt className="source-packages media-section">
        {label} · {items.length}개
        {pages > 1 && (
          <div>
            <button
              type="button"
              disabled={!page}
              aria-label={label + ' 이전 목록'}
              onClick={() => move(page - 1)}
            >
              <ChevronLeft />
            </button>
            {page + 1} / {pages}
            <button
              type="button"
              disabled={page + 1 === pages}
              aria-label={label + ' 다음 목록'}
              onClick={() => move(page + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </dt>
      <dd className="source-packages media-rows">
        {items.slice(start, start + pageSize).map((item, i) => children(item, i + start))}
      </dd>
    </>
  )
}
