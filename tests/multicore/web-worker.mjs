import { serveWebCpuWorker } from 'everlight-engine/cpu/web'
import { residentWorker } from 'everlight-engine/worlds'
import { executionEndpoint } from '../fixtures/execution/faults.mjs'
import '../../examples/multi-world-runtime/lab/driver.ts'

serveWebCpuWorker({
  execution: executionEndpoint(() => {
    setTimeout(() => {
      throw Error('injected termination')
    }, 0)
    return new Promise(() => {})
  }),
  resident: residentWorker(),
})
