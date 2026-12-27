import { useLayoutEffect, useRef, useState } from 'react'
import type { SelectionReport } from '../client'
import type { DecisionRow } from '../records'

type Recommendation = NonNullable<SelectionReport['advice']>
type Reply =
  | { state: 'pending' }
  | { state: 'error'; message: string }
  | { state: 'proposed'; action: number; until: number; valid: () => boolean }

export function Advice({
  source,
  row,
  label,
  accept,
}: {
  source: Recommendation
  row: DecisionRow
  label: (id: number) => string
  accept: (id: number) => void
}) {
  const [reply, setReply] = useState<Reply>()
  const pending = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    setReply(undefined)
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [source, row])
  useLayoutEffect(() => {
    if (reply?.state !== 'proposed') return
    const timer = window.setTimeout(
      () => {
        setReply({ state: 'error', message: '추천이 만료됐습니다. 다시 요청하세요.' })
      },
      Math.max(0, reply.until - performance.now()),
    )
    return () => window.clearTimeout(timer)
  }, [reply])
  const expired = () => setReply({ state: 'error', message: '선택이 바뀌었습니다. 다시 요청하세요.' })
  async function ask() {
    if (pending.current || !row.before) return
    const request = new AbortController()
    pending.current = request
    const { key } = row
    const bundle = source.bundleId
    // Check the exact public input twice, on receipt and on explicit confirmation.
    const original = row.before.point
    const observation = original.observation.slice()
    const mask = original.mask.slice()
    function valid() {
      const current = row.before?.point
      return (
        !!current &&
        key === row.key &&
        bundle === source.bundleId &&
        current.observation.length === observation.length &&
        current.mask.length === mask.length &&
        observation.every((v, i) => v === current.observation[i]) &&
        mask.every((v, i) => v === current.mask[i])
      )
    }
    setReply({ state: 'pending' })
    const deadline = performance.now() + 2000
    function timeout() {
      if (request.signal.aborted) return
      request.abort()
      pending.current = null
      setReply({ state: 'error', message: '2초 안에 응답이 없어 추천 요청을 취소했습니다.' })
    }
    const timer = window.setTimeout(timeout, 2000)
    request.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    try {
      const action = await source.ask(key, request.signal)
      if (request.signal.aborted) return
      if (performance.now() >= deadline) return timeout()
      if (!valid()) return expired()
      if (!Number.isSafeInteger(action) || !mask[action]) throw Error('invalid action')
      setReply({ state: 'proposed', action, until: performance.now() + 2000, valid })
    } catch {
      if (!request.signal.aborted)
        setReply({ state: 'error', message: '추천을 확인할 수 없습니다. 사본을 그대로 유지합니다.' })
    } finally {
      window.clearTimeout(timer)
      if (pending.current === request) pending.current = null
    }
  }
  return (
    <>
      <button
        data-testid="rl-ask"
        disabled={reply?.state === 'pending'}
        onClick={ask}
        title={'정책 묶음 ' + source.bundleId}
      >
        {reply?.state === 'pending' ? '추천 요청 중…' : '새 추천 요청'}
      </button>
      {reply?.state === 'error' && (
        <span role="alert" className="rl-warn" data-testid="rl-advice-error">
          {reply.message}
        </span>
      )}
      {reply?.state === 'proposed' && (
        <>
          <span data-testid="rl-advice" role="status">
            추천 {label(reply.action)} · 묶음 {source.bundleId.slice(0, 8)}
            {reply.action === row.event.action && ' · 기록과 같은 행동으로 분기할 필요가 없습니다.'}
          </span>
          {reply.action !== row.event.action && (
            <button
              data-testid="rl-accept-advice"
              onClick={() =>
                performance.now() < reply.until && reply.valid() ? accept(reply.action) : expired()
              }
            >
              사본에 적용
            </button>
          )}
        </>
      )}
    </>
  )
}
