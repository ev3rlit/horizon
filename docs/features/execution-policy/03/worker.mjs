import * as platform from 'platform'
import { reuse } from 'everlight-engine/cpu'
import { residentWorker } from 'everlight-engine/worlds'
import { executionWorker } from 'everlight-engine/execution'
import { seriesAdapter } from './series.ts'
import { terrainAdapter } from './terrain.mjs'
const serve = WEB ? platform.serveWebCpuWorker : platform.serveNodeCpuWorker
const perform = executionWorker([seriesAdapter(), terrainAdapter])
// Simulate a worker exiting after computation and before replying. Only
// generation one of the dedicated recovery fixture triggers this fault.
function execution(packet, slot) {
  const result = perform(packet, slot)
  if (
    packet.phase === 'advance' &&
    packet.items.some(
      ({ request: r }) => r.scope.id === 'Recover' && r.scope.generation === 1 && r.seq === 2,
    )
  ) {
    setTimeout(() => {
      throw Error('policy03 simulated worker loss')
    }, 0)
    return new Promise(() => {})
  }
  return result
}
serve({ resident: residentWorker(), execution }, reuse())
