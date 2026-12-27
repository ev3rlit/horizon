import { PanelBody } from './PanelBody'
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { openPlanExamples } from '../../../../examples/interface-intent/plan-editor'
import { planDrafts } from '../panels/plan-review'
import type { Editor } from '../model/editor'
import '../plan-review.css'

function amounts(values: Record<string, number>) {
  return (
    Object.entries(values)
      .map(([unit, n]) => n.toLocaleString('ko-KR') + ' ' + unit)
      .join(' · ') || '0'
  )
}

export function PlanReview({ editor, id }: { editor: Editor; id: string }) {
  const drafts = planDrafts(editor.instances, id, openPlanExamples)
  const [selection, select] = useState(0)
  const [message, report] = useState('')
  const [sending, setSending] = useState(false)
  const draft = drafts[selection]
  const view = draft.view()
  const review = view?.review
  function update(message = '') {
    report(message)
    editor.notify()
  }
  async function send() {
    setSending(true)
    try {
      const status = await draft.execute()
      update(status === 'applied' ? '구매를 확정했습니다.' : '주문 상태 · ' + status)
    } catch {
      update('결과를 확인할 수 없습니다. 주문 기록을 다시 읽으세요.')
    } finally {
      setSending(false)
    }
  }
  const busy = sending || editor.busy
  return (
    <div className="studio-panel plan-review">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          selection: (
            <div className="caption-row">
              <select
                aria-label="검토할 계획"
                disabled={busy}
                value={selection}
                onChange={(e) => {
                  select(Number(e.target.value))
                  report('')
                }}
              >
                {drafts.map((d, i) => (
                  <option key={i} value={i}>
                    {d.title}
                  </option>
                ))}
              </select>
              <button
                className="button"
                disabled={busy}
                onClick={() => {
                  draft.refresh()
                  update('현재 판본을 읽었습니다.')
                }}
              >
                다시 읽기
              </button>
            </div>
          ),
          revision: !view ? (
            <p role="alert">이 의도를 열람할 수 없습니다.</p>
          ) : (
            <>
              <div className="caption-row">
                <strong>
                  {view.intent.id} · 의도 {view.intent.revision}판
                </strong>
                <small>로컬 예제</small>
              </div>
              {view.stale && (
                <p role="alert">다른 편집이 적용되었습니다. 현재 판본을 다시 읽고 수정하세요.</p>
              )}
            </>
          ),
          edit: view && (
            <>
              <fieldset disabled={busy || view.stale}>
                <legend>목표와 제약</legend>
                {view.fields.map(({ key, label, editable, options, value, draft: next }) => {
                  const change = (input: string | number | boolean) => {
                    draft.change(key, input)
                    update()
                  }
                  return (
                    <label key={key}>
                      <span>{label ?? key}</span>
                      {options ? (
                        <select
                          aria-label={label ?? key}
                          disabled={!editable}
                          value={String(next)}
                          onChange={(e) => change(e.target.value)}
                        >
                          {options.map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      ) : typeof value === 'boolean' ? (
                        <input
                          aria-label={label ?? key}
                          disabled={!editable}
                          type="checkbox"
                          checked={Boolean(next)}
                          onChange={(e) => change(e.target.checked)}
                        />
                      ) : (
                        <input
                          aria-label={label ?? key}
                          disabled={!editable}
                          className="line-edit"
                          type={typeof value === 'number' ? 'number' : 'text'}
                          value={Number.isNaN(next) ? '' : String(next)}
                          onChange={(e) =>
                            change(typeof value === 'number' ? e.target.valueAsNumber : e.target.value)
                          }
                        />
                      )}
                    </label>
                  )
                })}
              </fieldset>
              {!!view.changed.length && (
                <div className="plan-diff">
                  {view.changed.map(({ key, label, value, draft }) => (
                    <div className="row" key={key}>
                      <span>{label ?? key}</span>
                      <del>{String(value)}</del>
                      <ArrowRight />
                      <ins>{Number.isNaN(draft) ? '미입력' : String(draft)}</ins>
                    </div>
                  ))}
                  <small>
                    수정하면 이전 판본의 승인과 미전송 예약이 해제됩니다. 미확인 주문은 대조가
                    필요합니다.
                  </small>
                </div>
              )}
              <button
                className="button primary"
                disabled={busy || view.stale || !view.changed.length}
                onClick={() =>
                  update(
                    draft.apply()
                      ? '수정했습니다. 실행하려면 새 계획에 동의하세요.'
                      : '수정할 수 없습니다. 입력과 판본을 확인하세요.',
                  )
                }
              >
                수정 확정
              </button>
            </>
          ),
          approval: view && (
            <>
              {review && (
                <div className="plan-terms">
                  <div className="caption-row">
                    <strong>
                      {review.plan} · 계획 {review.planRevision}판
                    </strong>
                    <small>{view.approved ? '승인함' : '검토 중'}</small>
                  </div>
                  <div>
                    {view.actor} 계정 · {view.delegate} 위임 · {review.selected.target}
                  </div>
                  <code>
                    {review.step} · {review.selected.action}({review.selected.value})
                  </code>
                  <small>선행 단계 · {review.selected.requires.join(', ') || '없음'}</small>
                  <div>예상 효과 · {review.selected.effects.join(' · ')}</div>
                  <div>비용 상한 · {amounts(review.selected.limits)}</div>
                </div>
              )}
              <small>
                기한 {view.expiresUs.toLocaleString('ko-KR')} µs · 남은 접수 {view.remaining}회<br />
                예약 {amounts(view.reserved)} · 사용 {amounts(view.spent)}
              </small>
              {review && (
                <div className="row">
                  <button
                    className="button"
                    disabled={
                      busy || view.stale || !!view.changed.length || view.approved || !view.remaining
                    }
                    onClick={() =>
                      update(
                        draft.approve()
                          ? '이 단계의 실행에 동의했습니다.'
                          : '승인을 확인할 수 없습니다. 다시 읽으세요.',
                      )
                    }
                  >
                    실행 동의
                  </button>
                  {draft.executable && (
                    <button
                      className="button primary"
                      disabled={
                        busy || view.stale || !!view.changed.length || !view.approved || !view.remaining
                      }
                      onClick={send}
                    >
                      주문 실행
                    </button>
                  )}
                </div>
              )}
            </>
          ),
          orders: view?.orders.map((o) => (
            <div className="plan-terms" key={o.id}>
              <strong>
                {o.id} · 의도 {o.revision}판 · {o.step} · {o.status}
              </strong>
              <div>승인 효과 · {o.expected.join(' · ')}</div>
              <div>
                실제 효과 ·{' '}
                {o.actual?.join(' · ') ??
                  (['rejected', 'cancelled'].includes(o.status) ? '없음' : '미확인')}
              </div>
            </div>
          )),
          status: <span role="status">{message}</span>,
        }}
      />
    </div>
  )
}
