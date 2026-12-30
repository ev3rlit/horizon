import { serveNodeCpuWorker } from '../../packages/engine/src/cpu/node.js'
import { cpuTransfer, type CpuHandler } from '../../packages/engine/src/cpu/worker.js'

const echo: CpuHandler = async (data, slot) => {
  const packet = (data ?? {}) as { op?: string; bytes?: Float32Array }
  if (packet.op === 'hang') await new Promise(() => {})
  if (packet.op === 'exit') process.exit(1)
  if (packet.op === 'fail' && slot === 1) throw new Error('injected')
  const result = { slot, data }
  return packet.bytes ? cpuTransfer(result, [packet.bytes.buffer as ArrayBuffer]) : result
}
serveNodeCpuWorker({ execution: echo, resident: echo })
