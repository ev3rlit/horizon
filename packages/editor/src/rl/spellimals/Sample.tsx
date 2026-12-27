import { Decisions, Detail, Rewards, SelectDecision } from './Decisions'
import { Comparison, Evaluation } from './Inspector'
import { Generic } from '../workspace/Fields'
import { dual, needsDecision } from '../workspace/session'
import type { Props } from '../workspace'

export default function Sample(props: Props) {
  const { view } = props
  const { node, source, run, selected: index } = view
  if (!source?.report || source.report.adapter !== 'spellimals') return null
  const report = source.report
  const kind = node.kind
  function content() {
    if (kind === 'rl-compare')
      return (
        <div className="rl-inspect-body">
          <Comparison report={report} />
        </div>
      )
    if (kind === 'rl-evaluation')
      return (
        <div className="rl-inspect-body">
          <Evaluation report={report} />
        </div>
      )
    if (kind === 'rl-rewards') return <Rewards {...props} />
    if (
      kind === 'rl-decisions' ||
      kind === 'rl-seats' ||
      (!source!.rows.length && kind !== 'rl-trainer')
    )
      return kind === 'rl-decisions' && source!.rows.length ? (
        <Decisions {...props} />
      ) : (
        <Generic report={report} run={run} />
      )
    return <Detail {...props} report={report} />
  }
  return (
    <>
      <div className="rl-context">
        <code title={report.runId}>{report.runId.slice(0, 8)}</code>
        {index && (
          <span>
            {index.slot} · {index.generation}세대 · 결정 {index.decision}
          </span>
        )}
        {view.mismatch && <span className="rl-warn">다른 실행의 선택 · 강조 해제</span>}
        {(dual(kind) || needsDecision(kind)) && !node.decisionFrom && source.rows.length > 0 && (
          <SelectDecision {...props} />
        )}
      </div>
      {content()}
    </>
  )
}
