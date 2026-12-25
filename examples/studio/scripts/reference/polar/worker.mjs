import { parentPort, workerData } from 'node:worker_threads'
import { register } from 'tsx/esm/api'

register()
const { renderWorker } = await import('./workers.ts')
parentPort.postMessage(renderWorker(workerData))
