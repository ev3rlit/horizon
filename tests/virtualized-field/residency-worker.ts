// Only the untimed memory pass uses this wrapper. The handler and wire are unchanged.
import { getHeapStatistics } from 'node:v8'
import { getEnvironmentData } from 'node:worker_threads'
import * as cpu from 'everlight-engine/cpu/node'
import * as field from 'everlight-engine/field'

const peaks = getEnvironmentData('field-residency') as Float64Array
cpu.serveNodeCpuWorker({
  execution(input, slot) {
    if (!peaks[slot * 3 + 2]) global.gc!()
    const reply = field.transportWorker(input, slot)
    const i = slot * 3
    const { used_heap_size: js, external_memory: external } = getHeapStatistics()
    peaks[i] = Math.max(peaks[i], js)
    peaks[i + 1] = Math.max(peaks[i + 1], external)
    if (++peaks[i + 2] % 10 === 0) global.gc!()
    return reply
  },
})
