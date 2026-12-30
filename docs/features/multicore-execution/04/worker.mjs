import { residentWorker } from 'everlight-engine/worlds'
import { executionWorker } from 'everlight-engine/execution'
import { responder } from 'engine-internal/cpu/endpoint.js'
import './driver.mjs'
import { fieldsProbe } from './fields.mjs'

const port = WEB ? self : (await import('node:worker_threads')).parentPort
const fields = fieldsProbe()
let trace
const clock = () => performance.timeOrigin + performance.now()
function track(handler) {
  return (packet, slot) => {
    const range = packet.rows?.length ?? packet.items?.length ?? packet.paths?.length ?? 0
    const start = clock()
    const answer = handler(packet, slot)
    trace = { range, start, end: clock(), grids: fields.take() }
    return answer
  }
}
const handle = responder(
  { resident: track(residentWorker()), execution: track(executionWorker([fields.adapter])) },
  (data, transfer) => {
    if (data.header.packet === 0) data.trace = trace
    port.postMessage(data, transfer ?? [])
  },
)
function incoming(data) {
  if (!data.header.packet) {
    fields.verify(data.audit)
    trace = { start: clock(), end: clock(), range: 0, grids: 0 }
  }
  handle(data).catch((e) =>
    setTimeout(() => {
      throw e
    }, 0),
  )
}
if (WEB) port.onmessage = ({ data }) => incoming(data)
else port.on('message', incoming)
