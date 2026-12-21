import { parentPort, workerData } from 'node:worker_threads'
import { compileTrialsResult, executeTrials } from './index.js'

const port = parentPort
if (port && workerData === null) {
  let current: ReturnType<typeof compileTrialsResult> | undefined
  port.on('message', ({ part, repeat }) => {
    if (!repeat || !current) current = compileTrialsResult(part)
    port.postMessage(current.ok ? current.value.run() : current)
  })
} else port?.postMessage(executeTrials(workerData))
