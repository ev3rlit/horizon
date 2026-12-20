import { parentPort, workerData } from 'node:worker_threads'
import { register } from 'tsx/esm/api'

register()
const { draw } = await import('./trace.ts')
parentPort.postMessage(draw(workerData))
