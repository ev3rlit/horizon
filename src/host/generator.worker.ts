import { generateParts, type GenerationJob } from '../engine/compile'
self.onmessage = ({ data }: MessageEvent<GenerationJob>) => {
  const output = generateParts(data)
  const transfer: Transferable[] = []
  if (output.noise) transfer.push(output.noise.buffer as ArrayBuffer)
  if (output.terrain)
    transfer.push(
      output.terrain.positions.buffer as ArrayBuffer,
      output.terrain.indices.buffer as ArrayBuffer,
    )
  self.postMessage(output, { transfer })
}
