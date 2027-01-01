import * as cpu from 'everlight-engine/cpu/node'
import * as field from 'everlight-engine/field'

// Deliberately invalid replies to exercise independent mass and moment checks.
cpu.serveNodeCpuWorker({
  execution(raw, slot) {
    const reply = field.transportWorker(raw, slot)
    if (slot === 1) {
      const values = new Float64Array(reply.data)
      if (reply.revision === 1) values[0] += 1
      if (reply.revision === 2) [values[0], values[1]] = [values[1], values[0]]
      if (reply.revision === 3) values[1] = NaN
      if (reply.revision === 4) reply.revision--
    }
    return reply
  },
})
