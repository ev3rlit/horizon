import type { Encoder } from '@everlight/rendering/device'

type Schedule = {
  submitWithFences(
    size: number,
    barrier: (labels: string[], last: boolean) => Promise<void>,
  ): Promise<void>
}
export type Batch = { labels: string[]; issueMs: number; signalMs: number }

/** No readbacks, synthetic work, fixed delays or per-pass timers. A WebGL sync
 * can only be observed in a later browser task. Yield to it as soon as possible. */
export function fence(gl: WebGL2RenderingContext) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  if (!sync) throw Error('Cannot insert command fence')
  gl.flush()
  return new Promise<void>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    function dispose() {
      port1.close()
      port2.close()
      gl.deleteSync(sync!)
    }
    port1.onmessage = () => {
      try {
        if (gl.isContextLost()) throw Error('WebGL context lost')
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS)
        if (status === gl.UNSIGNALED) return port2.postMessage(null)
        if (status !== gl.SIGNALED) throw Error('Unrecognized WebGL fence state')
        dispose()
        resolve()
      } catch (error) {
        dispose()
        reject(error)
      }
    }
    port2.postMessage(null)
  })
}

/** Still one encoder, one upload of its uniform arena, one elapsed query.
 * Drain only at command boundaries, never within a raster pass. */
export async function ordered(
  encoder: Encoder,
  size: number,
  close: () => void,
  drain: () => Promise<void>,
) {
  if (!('submitWithFences' in encoder) || typeof encoder.submitWithFences !== 'function')
    throw Error('Missing fenced command backend')
  let previous = performance.now()
  let ended = false
  const batches: Batch[] = []
  await (encoder as Encoder & Schedule).submitWithFences(size, async (labels, last) => {
    if (ended || !labels.length || labels.length > size) throw Error('Invalid command boundary')
    if (last) {
      close()
      ended = true
    }
    const sent = performance.now()
    await drain()
    const now = performance.now()
    batches.push({ labels, issueMs: sent - previous, signalMs: now - sent })
    previous = now
  })
  if (!ended) throw Error('Missing final fence')
  return batches
}
