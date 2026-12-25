import { useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { MediaWindow } from '../../../packages/engine/src/review'
import type { SourceSpan } from '../../../packages/engine/src/authoring'

export type MediaActions = {
  seek(tick: number): void
  go(source: SourceSpan): void
}
export function MediaTimeline({
  time,
  duration,
  window,
  seek,
}: {
  time: number
  duration: number
  window?: MediaWindow
  seek: MediaActions['seek']
}) {
  const { previousTick: before, nextTick: after } = window ?? {}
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
  controls,
  children,
}: {
  items: readonly T[]
  current?: number
  label: string
  controls?: ReactNode
  children: (item: T, index: number) => ReactNode
}) {
  const [page, move] = useState(() => Math.floor(Math.max(0, current) / pageSize))
  const pages = Math.ceil(items.length / pageSize)
  const start = Math.min(page, pages - 1) * pageSize
  if (!items.length) return null
  return (
    <>
      <dt className="source-packages media-section">
        {label} · {items.length}개{controls}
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
