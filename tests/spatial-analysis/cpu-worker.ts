import { serveNodeCpuWorker } from '../../packages/engine/src/cpu/node.js'
import { worker } from '../../packages/engine/src/observation/analysis/batch.js'

serveNodeCpuWorker({
  execution(data) {
    if (typeof data === 'object' && data && 'id' in data && data.id === 'exit') process.exit(17)
    return worker(data)
  },
})
