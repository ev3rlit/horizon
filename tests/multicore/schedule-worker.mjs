import { serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { residentWorker } from 'everlight-engine/worlds'
import { executionEndpoint } from '../fixtures/execution/faults.mjs'
import '../../examples/multi-world-runtime/lab/driver.ts'
serveNodeCpuWorker({ resident: residentWorker(), execution: executionEndpoint(() => process.exit(1)) })
