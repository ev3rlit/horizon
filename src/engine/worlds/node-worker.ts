import { parentPort, threadId } from 'node:worker_threads'
import { evaluator } from './worker.js'

const port = parentPort
const run = evaluator(threadId)
port?.on('message', (input) => port.postMessage(run(input)))
