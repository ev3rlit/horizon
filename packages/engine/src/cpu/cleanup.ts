import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import type { CpuLease } from './internal.js'

export function badReceipt(
  lease: CpuLease | undefined,
  lane: number,
  lastPublished: number,
  cause: EngineIssue,
) {
  return new EngineFault(
    issue('policy.cleanup', {
      context: {
        slot: lease?.slots[lane] ?? lane,
        lastPublished,
        lease: lease?.id ?? 0,
        generation: lease?.generations[lane] ?? 0,
      },
      cause,
    }),
  )
}

// A failed retirement must keep the slot fenced without hiding the first
// owner's invalid acknowledgement. Never put raw host exceptions in an issue.
export async function releaseLease(lease: CpuLease | undefined, clean: boolean, receipt?: EngineFault) {
  try {
    await lease?.release(clean && !receipt)
  } catch (error) {
    if (!receipt) throw error
    const { code, context, cause } = receipt.data
    throw new EngineFault(
      issue(code, {
        context: { ...context, retirement: asIssue(error).code },
        cause,
      }),
    )
  }
  if (receipt) throw receipt
}
