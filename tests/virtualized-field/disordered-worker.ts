import * as cpu from 'everlight-engine/cpu/node'
import * as field from 'everlight-engine/field'
cpu.serveNodeCpuWorker({
  execution: async (raw, slot) => {
    if (slot === 0) await new Promise((resolve) => setTimeout(resolve, 30))
    if (slot === 1 && (raw as { revision: number }).revision === 2) throw Error('Injected failure')
    return field.transportWorker(raw, slot)
  },
})
