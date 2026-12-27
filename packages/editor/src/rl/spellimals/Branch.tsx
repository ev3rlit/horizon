import { useEffect, useReducer, useRef, useState } from 'react'
import { cards } from '../../../../../examples/spellimals/cards'
import { savedAdvice, type branch, type DecisionRow } from '../records'
import type { SelectionReport } from '../client'
import { Advice } from './Advice'

type Result = { results?: ReturnType<typeof branch>; error?: string }
const outcomes = { dawn: '승리', dusk: '패배', draw: '무승부' }

export function Branch({
  report,
  row,
  cursor,
}: {
  report: SelectionReport
  row: DecisionRow
  cursor: { alternative?: number }
}) {
  const {
    before,
    event: { action, hand = [] },
  } = row
  const alternatives =
    before?.point.mask.flatMap((allowed, i) => (allowed && i !== action ? [i] : [])) ?? []
  const [chosen, choose] = useState(cursor.alternative ?? alternatives[0])
  const [edit, discardAdvice] = useReducer((revision: number) => revision + 1, 0)
  const [accepted, markAccepted] = useState<string>()
  const [answer, display] = useState<Result>({})
  const [busy, setBusy] = useState(false)
  const current = useRef<Worker | null>(null)

  function cancel() {
    current.current?.terminate()
    current.current = null
  }
  useEffect(() => cancel, [])
  if (!before || action === undefined) return <p>이 선택에서 재생할 수 있는 다른 행동이 없습니다.</p>
  function select(id: number, bundle?: string) {
    discardAdvice()
    markAccepted(bundle)
    cancel()
    setBusy(false)
    cursor.alternative = id
    choose(id)
    display({})
  }
  function simulate() {
    if (!alternatives.includes(chosen) || current.current) return
    discardAdvice()
    display({})
    setBusy(true)
    try {
      const worker = new Worker(new URL('./branch.worker.ts', import.meta.url), { type: 'module' })
      current.current = worker
      function finish(value: Result) {
        if (current.current !== worker) return
        cancel()
        setBusy(false)
        display(value)
      }
      worker.onmessage = ({ data }: MessageEvent<Result>) => finish(data)
      worker.onerror = () => finish({ error: '분기 재생기를 시작할 수 없습니다.' })
      worker.postMessage({ row, action: chosen })
    } catch {
      cancel()
      setBusy(false)
      display({ error: '선택 기록을 분기 재생기로 보낼 수 없습니다.' })
    }
  }
  const label = (id: number) =>
    [id, cards.get(hand[Math.floor(id / 7)])?.title, before.party.dawn.units[(id % 7) - 1]?.name]
      .filter((v) => v !== undefined)
      .join(' · ')
  const pre = savedAdvice(report, row, 'before'),
    post = savedAdvice(report, row, 'after')
  return (
    <>
      <div className="rl-line rl-branch">
        <b>기록 {label(action)}</b>
        {alternatives.length ? (
          <>
            <select
              aria-label="대체 행동"
              data-testid="rl-alternative"
              value={chosen}
              onChange={(e) => select(Number(e.target.value))}
            >
              {alternatives.map((id) => (
                <option key={id} value={id}>
                  {label(id)}
                </option>
              ))}
            </select>
            <button data-testid="rl-fork" className="rl-primary" onClick={simulate} disabled={busy}>
              {busy ? '재생 중…' : '두 분기 재생'}
            </button>
            {busy && <button onClick={() => select(chosen)}>취소</button>}
          </>
        ) : (
          <span>기록한 행동만 허용됩니다.</span>
        )}
        {report.advice && (
          <Advice
            key={edit}
            source={report.advice}
            row={row}
            label={label}
            accept={(id) => select(id, report.advice?.bundleId)}
          />
        )}
        {pre === undefined && post === undefined ? (
          report.advice ? null : (
            <span>
              같은 입력의 저장 답 없음 · 새 추천은 <code>learning:play</code>
            </span>
          )
        ) : (
          [pre, post].map(
            (id, i) =>
              id !== undefined && (
                <button key={i} disabled={!alternatives.includes(id)} onClick={() => select(id)}>
                  {i ? '학습 후' : '학습 전'} 추천 · {label(id)}
                </button>
              ),
          )
        )}
      </div>
      <p>
        {accepted && (
          <strong role="status">
            묶음 {accepted.slice(0, 8)}의 추천 {label(chosen)}을 사본에 적용했습니다.{' '}
          </strong>
        )}
        첫 행동 이후는 각각 자동으로 선택합니다. 수정 사본(manual)은 학습·점검·평가에서 제외됩니다.
      </p>
      {answer.error && (
        <p role="alert" className="rl-warn">
          {answer.error}
        </p>
      )}
      {answer.results && (
        <table>
          <thead>
            <tr>
              <th>분기</th>
              <th>행동 순서</th>
              <th>최종 무리</th>
              <th>승패</th>
              <th>분기 보상 합계</th>
            </tr>
          </thead>
          <tbody data-testid="rl-branches">
            {answer.results.map((result, i) => (
              <tr key={i}>
                <td>{i ? '대안' : '기록 선택'}</td>
                <td>
                  <code>{result.actions.join(' → ')}</code>
                </td>
                <td>{result.roster.join(' · ')}</td>
                <td>{outcomes[result.outcome]}</td>
                <td>{result.reward}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
