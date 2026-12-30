import * as platform from 'platform'
import { reuse } from 'everlight-engine/cpu'
import { residentWorker } from 'everlight-engine/worlds'
import { executionWorker } from 'everlight-engine/execution'
import '../../../../examples/multi-world-runtime/lab/driver.ts'
import { terrainAdapter } from '../../../../packages/rendering/src/features/field/execution.ts'
import { adapter } from '../01/series.mjs'
import { spans, observe, now } from './trace.mjs'

const port = WEB ? self : (await import('node:worker_threads')).parentPort
const serve = WEB ? platform.serveWebCpuWorker : platform.serveNodeCpuWorker
let trace
function record(handler) {
  return (data, slot) => {
    spans.length = 0
    const start = now()
    const output = handler(data, slot)
    const end = now()
    const ids =
      data.source?.sessions?.map((s) => s.scope.id) ??
      data.items?.map((row) => row.request.scope.id) ??
      data.rows?.map((row) => row.worldId) ??
      data.paths?.map((path) => path.at(-1))
    trace = {
      origin: performance.timeOrigin,
      start,
      end,
      phase: data.phase,
      count: ids?.length ?? 0,
      ids,
      compute: spans.length ? spans.slice() : undefined,
    }
    return output
  }
}
const post = port.postMessage.bind(port)
port.postMessage = (packet, ...args) => {
  if (packet.header.packet === 0 && packet.header.phase !== 'hello') packet.trace = trace
  trace = undefined
  return post(packet, ...args)
}
serve(
  {
    resident: record(residentWorker()),
    execution: record(executionWorker([observe(terrainAdapter), observe(adapter)])),
  },
  reuse(),
)
