import type { Step, TrainingHistory } from './types'

export type ReturnPoint = { step: number; value: number; mean: number; slot: string; episode: number }
// Horizontal order is the commit order in the source, never a sort by slot.
export function episodeReturns(steps: readonly Step[], window = 10) {
  const open = new Map<string, { next: number; sum: number }>()
  const result: ReturnPoint[] = []
  let rolling = 0
  steps.forEach((row, i) => {
    const id = JSON.stringify([row.sessionRef, row.slot, row.generation, row.episode])
    const episode = open.get(id) ?? { next: 1, sum: 0 }
    // Never present the tail of a partially observed episode as a full return.
    episode.next = row.decision === episode.next ? row.decision + 1 : -1
    episode.sum += row.reward
    if (!row.terminal) {
      open.set(id, episode)
      return
    }
    open.delete(id)
    if (episode.next < 0) return
    rolling += episode.sum
    if (result.length >= window) rolling -= result[result.length - window].value
    result.push({
      step: i + 1,
      value: episode.sum,
      mean: rolling / Math.min(window, result.length + 1),
      slot: row.slot,
      episode: row.episode,
    })
  })
  return result
}
export function metricSeries(history: TrainingHistory) {
  const series = new Map<string, { step: number; value: number }[]>()
  for (const sample of history.metrics ?? []) {
    for (const [key, value] of Object.entries(sample.values)) {
      const points = series.get(key) ?? []
      points.push({ step: sample.step, value })
      series.set(key, points)
    }
  }
  return [...series]
}

// Keep the first and last points and the extremes of each line in each
// column. Summaries are always computed over the original samples.
export function plotSamples<T extends { step: number; value: number; mean?: number }>(
  points: T[],
  width: number,
) {
  if (points.length <= width * 4 + 2) return points
  const result = [points[0]]
  const left = points[0].step
  const span = Math.max(1, points.at(-1)!.step - left)
  for (let i = 1; i < points.length - 1;) {
    const edge = left + ((Math.floor(((points[i].step - left) * width) / span) + 1) * span) / width
    let low = i,
      high = i,
      bottom = i,
      top = i
    do {
      if (points[i].value < points[low].value) low = i
      if (points[i].value > points[high].value) high = i
      if (points[i].mean !== undefined) {
        if (points[i].mean! < points[bottom].mean!) bottom = i
        if (points[i].mean! > points[top].mean!) top = i
      }
      i++
    } while (i < points.length - 1 && points[i].step < edge)
    for (const k of [...new Set([low, high, bottom, top])].sort((a, b) => a - b)) result.push(points[k])
  }
  result.push(points.at(-1)!)
  return result
}
