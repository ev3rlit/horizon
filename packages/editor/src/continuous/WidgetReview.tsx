import { useState, useEffect } from 'react'
import { openGapWidget } from './widget'
import { ReviewChanges } from './ReviewChanges'
import './authoring.css'

function start() {
  const { owner } = openGapWidget()
  const proposals = [owner.branch('B'), owner.branch('C')]
  proposals[0].edit({ gap: 16 })
  proposals[1].edit({ gap: 12 })
  return { owner, proposals }
}

/** Open an independent UI document with two proposals based on the same original gap. */
export function WidgetReview() {
  const [{ owner, proposals }] = useState(start)
  const [index, select] = useState(0)
  const [state, refresh] = useState(owner.read)
  const [notice, say] = useState('두 작업자가 간격 8px에서 편집을 시작했습니다.')
  useEffect(() => owner.close, [owner])
  const review = owner.review(proposals[index], ['gap'])
  function perform(action: 'undo' | 'redo' | 'apply') {
    const result = action === 'apply' ? owner.apply(owner.approve(review)) : owner[action]()
    say(result.status === 'applied' ? '반영했습니다.' : '적용할 이력이 없습니다.')
    refresh(owner.read())
  }
  return (
    <div className="ca">
      <div className="ca-head">
        <a href="./?project=open">월드 열기</a> / 위젯 간격 검토
      </div>
      <div className="ca-status" role="status">
        {notice}
      </div>
      <div style={{ maxWidth: 520, margin: '48px auto', padding: 24 }}>
        <h2>연구동 상태 · r{state.revision}</h2>
        <div
          style={{
            display: 'grid',
            gap: Number(state.values.gap),
            padding: 20,
            background: '#1c252c',
            marginBottom: 20,
          }}
        >
          <b>연구동</b>
          <span>열림 · 간격 {state.values.gap}px</span>
        </div>
        <div className="ca-line">
          {proposals.map((b, i) => (
            <button key={b.id} aria-pressed={i === index} onClick={() => select(i)}>
              {b.id} · {b.read().values.gap}px
            </button>
          ))}
        </div>
        <ReviewChanges review={review} original={state.values} />
        <div className="ca-line" style={{ marginTop: 20 }}>
          <button
            className="ca-main"
            disabled={!review.writes.length || !!review.conflicts.length}
            onClick={() => perform('apply')}
          >
            승인 후 적용
          </button>
          <button onClick={() => perform('undo')}>실행 취소</button>
          <button onClick={() => perform('redo')}>다시 실행</button>
        </div>
      </div>
    </div>
  )
}
