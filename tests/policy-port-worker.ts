import { serveNodeCpuWorker } from '../packages/engine/src/cpu/node.js'
import { reuse } from '../packages/engine/src/cpu/platform.js'
import { executionWorker } from '../packages/engine/src/execution/batch-worker.js'
import { seriesAdapter } from './fixtures/execution/series.js'

serveNodeCpuWorker({ execution: executionWorker([seriesAdapter()]) }, reuse())
