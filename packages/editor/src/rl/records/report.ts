import type { Source } from './files'
import type { Report } from './types'

export function emptyReport(src: Source, runId = '', task = ''): Report {
  return {
    runId,
    task,
    status: src.live ? '작성 중' : '판정 불가',
    fields: [],
    seats: [],
    rows: [],
    issues: src.issues,
    checks: [],
    trainer: [],
    counts: { preparations: 0, steps: 0, tails: 0, terminals: 0, attempts: 0, recoveries: 0 },
    comparison: { probes: [], changed: 0, scores: [], fork: [], modelVerified: false },
  }
}
