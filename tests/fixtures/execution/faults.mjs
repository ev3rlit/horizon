import { executionWorker } from 'everlight-engine/execution'
import { terrainAdapter } from '../../../packages/rendering/src/features/field/execution.ts'
import { seriesAdapter } from './series.ts'

export function executionEndpoint(crash) {
  const run = executionWorker([terrainAdapter, seriesAdapter(), seriesAdapter(true)])
  let behavior
  return async (packet, slot) => {
    if (packet.phase === 'install') {
      behavior = packet.source.sessions[0].scope.id
      if (behavior === 'mismatch') return { phase: 'install', adapter: null }
    }
    if (packet.phase === 'advance' || packet.phase === 'prepare') {
      if (behavior === 'exit') return crash()
      if (slot === 0 && behavior !== 'normal')
        await new Promise((resolve) => setTimeout(resolve, behavior === 'wait' ? 900 : 25))
    }
    const reply = await run(packet, slot)
    if (packet.phase === 'advance') {
      if (behavior === 'duplicate') reply.rows[1] = reply.rows[0]
      if (behavior === 'foreign') {
        const clone = structuredClone(reply)
        clone.rows[0].row.report.notices[0].turn[0].ticket.at++
        return clone
      }
    }
    if (packet.phase === 'prepare') {
      if (behavior === 'forged')
        return { ...reply, ticket: { ...reply.ticket, path: ['series', 'right'] } }
      if (behavior === 'size') reply.results[0].value.samples = new Float32Array(2)
    }
    return reply
  }
}
