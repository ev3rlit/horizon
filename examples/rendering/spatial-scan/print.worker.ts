import { scanPolicy } from './sampling'
import { output, restoreFrame } from '@everlight/rendering/offline'
import type { CapturedScene } from '@everlight/rendering/offline'

const worker = self as unknown as { postMessage: (msg: unknown, transfer?: Transferable[]) => void }
self.onmessage = async ({ data }: { data: { source: CapturedScene; spp: number } }) => {
  try {
    const frame = restoreFrame(data.source)
    const result = await output(frame, scanPolicy(data.spp), {
      onProgress: (p) => worker.postMessage({ paths: p.paths }),
    })
    const {
      rgb,
      sourceKey,
      viewKey,
      film: { radiance, depth, emission },
    } = result
    worker.postMessage({ rgb, radiance, depth, emission, sourceKey, viewKey }, [
      depth.buffer as ArrayBuffer,
      emission.buffer as ArrayBuffer,
      rgb.buffer as ArrayBuffer,
      radiance.buffer as ArrayBuffer,
    ])
  } catch (error) {
    worker.postMessage({ error: String(error) })
  }
}
