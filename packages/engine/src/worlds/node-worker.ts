import { threadId } from 'node:worker_threads'
import { serveNodeCpuWorker } from '../cpu/node.js'
import { residentWorker } from './resident-worker.js'
import { evaluator } from './worker.js'
import type { JobMessage } from './pool.js'

const run = evaluator(threadId)
serveNodeCpuWorker({ resident: residentWorker(), prediction: (input) => run(input as JobMessage) })
