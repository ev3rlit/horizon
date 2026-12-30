import { reuse } from 'everlight-engine/cpu'
import { serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { executionWorker, type ExecutionOwner } from 'everlight-engine/execution'
import { residentWorker } from 'everlight-engine/worlds'
import { seriesAdapter } from './fixtures/execution/series.js'

const run = executionWorker([seriesAdapter()])
type Installation = {
  phase: string
  slot: number
  source: { sessions: readonly ExecutionOwner[] }
  resume?: { sessions: readonly ExecutionOwner[] }
}
serveNodeCpuWorker(
  {
    resident: residentWorker(),
    execution(data, slot) {
      // These fixture owner names independently pin the expected packet
      // subset. A modulo-only installer cannot pass the balanced case.
      const p = data as Installation
      if (p.phase === 'install') {
        for (const { scope } of [...p.source.sessions, ...(p.resume?.sessions ?? [])]) {
          const lane = /^lane(\d+)_/.exec(scope.id)
          if (lane && Number(lane[1]) !== p.slot) throw Error('unexpected owner placement')
        }
      }
      return run(data, slot)
    },
  },
  reuse(),
)
