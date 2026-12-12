import { compile } from '../engine/compile'
import type { World } from '../engine/world'
self.onmessage = ({ data }: MessageEvent<World>) => {
  const output = compile(data)
  self.postMessage(output, {
    transfer: [output.noise.buffer, output.terrain.positions.buffer, output.terrain.indices.buffer],
  })
}
