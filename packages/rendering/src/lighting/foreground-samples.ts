import type { ViewReport } from '../host/types'
import { costWindow } from './cache-budget'

export const backgroundPass = (label: string) =>
  /^(probes\.|lighting\.(filter|partial|reduce|publish|hitPartial|hitReduce|hitPublish|collectReceivers|readReceivers))/.test(
    label,
  )

/** Whole queries have no pass boundaries. A submission with no refresh work
 * can still bound the next foreground. Never subtract an estimated background
 * from a mixed query, or issue several refreshes against one observation. */
export function isolatedForeground() {
  const window = costWindow()
  let first = -1,
    last = -1,
    seen = -1,
    epoch: number | undefined
  let offer: number | undefined
  type Record = Pick<ViewReport, 'submission' | 'timing'>
  function observe({ submission: current, timing: t }: Record) {
    offer = undefined
    if (current === undefined || !Number.isSafeInteger(current) || current <= last) return
    last = current
    if (first < 0) first = current
    if (
      !t ||
      t.submission == null ||
      t.deviceGeneration == null ||
      !Number.isSafeInteger(t.submission) ||
      !Number.isSafeInteger(t.deviceGeneration) ||
      t.submission < first ||
      t.submission <= seen ||
      t.submission > current ||
      current - t.submission > 2 ||
      t.gpu == null ||
      !(t.gpu >= 0 && Number.isFinite(t.gpu))
    )
      return
    epoch ??= t.deviceGeneration
    if (t.deviceGeneration !== epoch) return
    seen = t.submission
    if (
      t.passes.some(
        (p) =>
          p.milliseconds !== null || backgroundPass(p.label) || p.label.startsWith('lighting.layer'),
      )
    )
      return
    const ran = (id: string) => t.passes.some((p) => p.label === id)
    if (!ran('present') || !ran('lighting.observeSurface') || !ran('lighting.ambient')) return
    window.observe(t.gpu)
    if (window.count() === 60) offer = Math.max(window.p95(), t.gpu)
  }
  return {
    observe,
    count: window.count,
    /** Taken only for the following submission. An incomplete fence, a late
     * reading or a duplicate cannot replenish an expended observation. */
    take(completed: boolean) {
      const ms = offer
      offer = undefined
      return completed ? ms : undefined
    },
  }
}
