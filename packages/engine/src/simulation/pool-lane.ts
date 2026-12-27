import { Worker } from 'node:worker_threads'
import { resident, type Request, type Response } from './pool-resident.js'

type Pending = { request: number; resolve(reply: Response | undefined): void }
export type Lane = {
  epoch: number
  listeners(): number
  send(work: Request): Promise<Response | undefined>
  close(): Promise<void>
}

// The supervisor admits a single chunk at a time per lane. The owner epoch
// fences replacement threads even when a delayed message has the right id.
export function openLane(
  index: number,
  epoch: number,
  serial: boolean,
  retired: (pending: Promise<void>) => void,
): Lane {
  if (serial) {
    const local = resident(0)
    return {
      epoch,
      listeners: () => 0,
      async send(work) {
        return local.run(work)
      },
      async close() {
        local.close()
      },
    }
  }
  const source = import.meta.url.endsWith('.ts')
  const worker = new Worker(new URL(source ? './pool-thread.ts' : './pool-thread.js', import.meta.url), {
    name: 'simulation-' + index,
    execArgv: [],
  })
  let active: Pending | undefined
  let closing: Promise<void> | undefined
  function close() {
    if (!closing) {
      closing = worker.terminate().then(() => undefined)
      retired(closing)
      active?.resolve(undefined)
      active = undefined
    }
    return closing
  }
  worker.on('message', (reply: Response) => {
    if (closing || !active || reply.request !== active.request) return
    worker.unref()
    active.resolve(reply)
    active = undefined
  })
  worker.on('error', close)
  worker.on('messageerror', close)
  worker.once('exit', close)
  return {
    epoch,
    listeners: () => worker.listenerCount('message'),
    send(work) {
      return new Promise((resolve) => {
        active = { request: work.request, resolve }
        try {
          worker.ref()
          worker.postMessage(work)
        } catch {
          void close()
        }
      })
    },
    close,
  }
}
