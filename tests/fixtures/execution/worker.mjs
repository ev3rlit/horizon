import { serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { executionEndpoint } from './faults.mjs'
serveNodeCpuWorker({ execution: executionEndpoint(() => process.exit(1)) })
