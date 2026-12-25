/**
 * The worker script loaded by worlds/web.
 * @module
 */
import { evaluator } from './worker.js'
import type { JobMessage, WorkerReply } from './pool.js'

declare const self: {
  name: string
  onmessage: (event: { data: JobMessage }) => void
  postMessage(reply: WorkerReply): void
}
// Browsers expose a worker name, not an OS thread ID.
const run = evaluator(Number(self.name.split('-').at(-1)) || 1)
self.onmessage = ({ data }) => self.postMessage(run(data))
