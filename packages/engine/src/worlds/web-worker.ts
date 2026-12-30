/**
 * The worker script loaded by worlds/web.
 * @module
 */
import { serveWebCpuWorker } from '../cpu/web.js'
import { residentWorker } from './resident-worker.js'
import { evaluator } from './worker.js'
import type { JobMessage } from './pool.js'

declare const self: { name: string }
const run = evaluator(Number(self.name.split('-').at(-1)) || 1)
serveWebCpuWorker({ resident: residentWorker(), prediction: (input) => run(input as JobMessage) })
