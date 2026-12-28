import { resume } from '../../../../../examples/spellimals/journey'
import { branch as play } from '../../../../../examples/spellimals/learning/compare'
import { draft, select } from '../../../../../examples/spellimals/learning/draft'
import type { DecisionRow, Report } from '../records/types'
import { equal } from '../records/files'

// A fixed answer is never inferred from just a seed, round or legal action.
export function savedAdvice(report: Report, row: DecisionRow, stage: 'before' | 'after') {
  const current = report.rows.find((r) => r.key === row.key)
  if (!current?.before || !equal(current.before, row.before)) return
  const matches = report.comparison.probes.filter((probe) => probe.matchingKeys?.includes(row.key))
  if (matches.length !== 1) return
  const action = matches[0][stage]
  if (current.before.point.mask[action]) return action
}

// This helper receives immutable public data only. It cannot submit anything to a host.
export function branch(row: DecisionRow, action: number) {
  const original = row.event.action,
    input = row.before
  if (original === undefined || !input || action === original || !input.point.mask[action])
    throw Error('다른 허용 행동을 고르세요.')
  const origin = resume(input.log)
  const menu = draft(origin)
  if (
    !equal(origin.party, input.party) ||
    !equal(menu.mask, input.point.mask) ||
    !equal(select(menu, original), row.event.choice)
  )
    throw Error('손패와 선택 기록이 다릅니다.')
  return [original, action].map((first) => {
    const fork = play(origin, first)
    const actions = fork.log.turns.slice(origin.log.turns.length).map((turn, i) => {
      if (i === 0) return first
      const state = resume({ ...fork.log, turns: fork.log.turns.slice(0, origin.log.turns.length + i) })
      const auto = draft(state)
      if (!equal(select(auto, auto.auto), turn.choice)) throw Error('분기 자동 선택 불일치')
      return auto.auto
    })
    return {
      actions,
      reward: fork.outcomes.reduce((n, r) => n + Math.round(r.reward * 10), 0) / 10,
      outcome: fork.verdict.outcome,
      roster: fork.party.dawn.units.map((u) => u.name),
    }
  })
}
