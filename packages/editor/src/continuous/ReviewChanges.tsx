import * as React from 'react'
import type { Review, Values } from 'everlight-engine/live'

const display = (values: Values, key: string) =>
  Object.hasOwn(values, key) ? String(values[key]) : '없음'

/** Render precisely the proposal that will be approved. World state and devices stay with the host. */
export function ReviewChanges({
  review,
  original,
}: {
  review: Review
  original: Values
}): React.ReactElement {
  return (
    <section aria-label="변경 검토">
      <p>
        {review.source} → 현재 r{review.targetRevision} · 변경 {review.writes.length}개
      </p>
      {review.writes.map((key) => (
        <div key={key}>
          <strong>{key}</strong> {display(original, key)} → {display(review.values, key)}
          {review.required.includes(key) && ' (필수)'}
        </div>
      ))}
      {review.conflicts.length > 0 && <p role="alert">충돌 · {review.conflicts.join(', ')}</p>}
      {review.excludedConflicts.length > 0 && (
        <p>선택 외 충돌 · {review.excludedConflicts.join(', ')}</p>
      )}
    </section>
  )
}
