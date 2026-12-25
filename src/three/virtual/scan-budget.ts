import { TextureBudget } from '../../../packages/engine/src/texture-budget'
import type { scanResidency, ScanTier } from './scan-residency'

export type ScanDemand = {
  key: string
  bytes: number
  tier: ScanTier
  fallback: 'multiscale' | 'far'
  priority: number
  forecast?: { ahead: ScanTier; soon: ScanTier }
  stream: ReturnType<typeof scanResidency>
}

// Each stream owns one distinct set and aggregates the views of all its
// placements. Keep outgoing sets charged until the last blended draw.
export function scanBudget(limitMiB: number, pinned: number, invalidate: () => void) {
  const ledger = new TextureBudget(limitMiB * 2 ** 20, pinned)
  let denied = 0,
    waiting = 0
  return {
    get stats() {
      return { ...ledger.stats, denied, waiting }
    },
    update(rows: ScanDemand[], now: number, still: boolean) {
      const plan = ledger.plan(
        rows.map(({ key, bytes, priority, tier, forecast }) => ({
          key,
          bytes,
          visible: tier === 'original' ? priority : 0,
          predicted: forecast?.ahead === 'original' ? priority : 0,
        })),
      )
      denied = plan.denied
      waiting = plan.waiting
      for (const { key, tier, forecast, stream, fallback } of rows) {
        const allow = plan.admitted.has(key)
        const desired = tier === 'original' && !allow ? fallback : tier
        const guess = !allow && forecast?.ahead === 'original' ? undefined : forecast
        stream.update(desired, guess, now, still)
        if (!allow && !stream.hasOriginal) ledger.release(key)
      }
      // A failed fallback keeps its last good high set. Do not spin a
      // paused viewport or the still-export loop on an unreleasable slot.
      if (waiting && rows.some(({ key, stream }) => plan.retire.includes(key) && stream.stats.failed)) {
        denied += waiting
        waiting = 0
      }
      // An outgoing resource may have been cancelled synchronously.
      if (waiting) queueMicrotask(invalidate)
    },
  }
}
