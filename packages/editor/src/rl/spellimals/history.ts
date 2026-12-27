import type { SelectionReport, TimelineRow } from '../client'
import type { DecisionRow } from '../records/types'
import type { MetricSample, Step, TrainingHistory } from '../platform/types'

// Keep the game's wire format, victory rules and trainer journal at the adapter boundary.
export function transition(row: TimelineRow, agent: string): Step {
  const { key, sessionRef, slot, generation, episode, decision, worker, event } = row
  const { reason, reward, ticks } = event.point
  const before = ('before' in row ? (row as DecisionRow).before : undefined)?.point
  return {
    key,
    sessionRef,
    slot,
    generation,
    episode,
    decision,
    worker,
    reward,
    reason,
    ticks,
    terminal: reason === 'victory' || reason === 'defeat' || reason === 'draw',
    agents: [{ name: agent, action: event.action, mask: before?.mask.slice() }],
    observation: before?.observation.slice(),
  }
}

export function history(report: SelectionReport): TrainingHistory {
  const steps = (report.timeline ?? report.rows)
    .filter((row) => row.decision > 0)
    .map((row) => transition(row, report.seats[0]?.name ?? 'dawn'))
  const metrics: MetricSample[] = []
  const result: TrainingHistory = { steps, metrics }
  let buffered: number | undefined
  for (const e of report.trainer) {
    if (e.kind === 'Gap') buffered = undefined
    if (e.kind === 'Buffered') buffered = e.buffered
    if (e.kind === 'UpdateSucceeded' && buffered !== undefined) {
      const values: Record<string, number> = Object.create(null)
      for (const [name, v] of Object.entries(e.metrics))
        if (typeof v === 'number' && Number.isFinite(v)) values[name] = v
      values['update/ms'] = e.durationMs
      metrics.push({ step: buffered, values })
    }
    if (
      e.kind === 'BundleVerified' &&
      !report.issues.length &&
      !report.trainer.some((item) => item.kind === 'Gap')
    ) {
      result.checkpoints = [
        { id: e.before, step: 0, label: '학습 전' },
        { id: e.after, step: steps.length, label: '학습 후' },
      ]
    }
  }
  return result
}
