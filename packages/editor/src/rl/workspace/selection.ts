import type { TimelineRow } from '../client'

type Target = Pick<TimelineRow, 'key' | 'slot' | 'sessionRef' | 'generation' | 'decision'>
export function ordered<T extends Target>(rows: readonly T[]) {
  return rows
    .filter((r) => r.decision > 0)
    .sort(
      (a, b) =>
        a.generation - b.generation ||
        a.decision - b.decision ||
        a.slot.localeCompare(b.slot) ||
        a.sessionRef.localeCompare(b.sessionRef),
    )
}

export function journey<T extends Target>(rows: readonly T[], selected: T) {
  return rows.filter((r) => r.sessionRef === selected.sessionRef && r.slot === selected.slot)
}

// One cursor per tool. A pinned or explicitly browsed key must never fall
// through to a different transition when it disappears from the source.
export function resolveSelection<T extends Target>(
  rows: readonly T[],
  key: string | undefined,
  follow: boolean,
): T | undefined {
  const row = key ? rows.find((r) => r.key === key) : rows[0]
  return follow && row
    ? rows.findLast((r) => r.sessionRef === row.sessionRef && r.slot === row.slot)
    : row
}

// Each line is one episode. Never interpolate reward across a reset, another
// host or a second session using the same slot label.
export function rewardSeries(rows: TimelineRow[]) {
  const series = new Map<string, { sum: number; points: { row: TimelineRow; total: number }[] }>()
  let extent = 0.01
  for (const row of rows) {
    const id = JSON.stringify([row.sessionRef, row.slot, row.generation, row.episode])
    const group = series.get(id) ?? { sum: 0, points: [] }
    group.sum += row.event.point.reward
    extent = Math.max(extent, Math.abs(group.sum))
    group.points.push({ row, total: group.sum })
    series.set(id, group)
  }
  return { series: [...series.values()], extent }
}
