import type { Compiler } from '../engine/runtime'
export const generate: Compiler = (world, signal) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' })
    function stop() {
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    function abort() {
      stop()
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort)
    worker.onmessage = (e) => {
      stop()
      resolve(e.data)
    }
    worker.onerror = (e) => {
      // Present generation failures through the same recoverable Studio alert.
      e.preventDefault()
      stop()
      reject(new Error(e.message))
    }
    worker.postMessage(world)
  })
