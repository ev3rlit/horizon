import { serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { reuse } from 'everlight-engine/cpu'
import { residentWorker } from 'everlight-engine/worlds'
import { executionWorker } from 'everlight-engine/execution'
import '../../../../examples/multi-world-runtime/lab/driver.ts'
import { terrainAdapter } from '../../../../packages/rendering/src/features/field/execution.ts'
import { adapter } from '../01/series.mjs'

serveNodeCpuWorker(
  {
    resident: residentWorker(),
    execution: executionWorker([terrainAdapter, adapter]),
  },
  reuse(),
)
