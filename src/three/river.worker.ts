import { bakeFlow, type RiverInput } from './river-field'

self.onmessage = ({ data }: MessageEvent<RiverInput>) => {
  try {
    const result = bakeFlow(data)
    self.postMessage(result, { transfer: [result.bytes.buffer] })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) })
  }
}
