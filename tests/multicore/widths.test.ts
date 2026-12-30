import test from 'node:test'
import { Worker } from 'node:worker_threads'

test('C1 • partial installation and delayed release on real Node ports at widths 1–16', async () => {
  const entry = new URL('./widths.mjs', import.meta.url).href
  const { verifyWidths }: { verifyWidths(worker: Worker, capacity: number): Promise<void> } =
    await import(entry)
  const launcher = `
    import {parentPort} from 'node:worker_threads'
    import {register} from ${JSON.stringify(import.meta.resolve('tsx/esm/api'))}
    register()
    const {attachWidthPort} = await import(${JSON.stringify(entry)})
    parentPort.on('message',attachWidthPort)
  `
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(launcher)), {
    execArgv: [],
  })
  try {
    await verifyWidths(worker, 256 * 1024 ** 2)
  } finally {
    await worker.terminate()
  }
})
