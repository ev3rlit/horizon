import { serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { residentWorker } from 'everlight-engine/worlds'
import '../../examples/multi-world-runtime/lab/driver'

serveNodeCpuWorker({ resident: residentWorker() })
