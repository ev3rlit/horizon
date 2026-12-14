import { generateParts, type GenerationJob } from '../engine/compile'
import { decodeElevation } from '../engine/elevation'

// Only accept resources from the build graph. A project cannot cause a file
// path or network URL to be opened. Plain procedural worlds load no map.
const maps = import.meta.glob<string>('../../worlds/relief/**/*.r16.gz', {
  query: '?url&inline',
  import: 'default',
})
async function packed(id: string, folder = '') {
  const load = maps['../../worlds/relief/' + folder + id + '.r16.gz']
  if (!load) throw new Error('설치되지 않은 표고 자료 · ' + id)
  const url = await load()
  const start = url.indexOf(';base64,')
  if (start < 0) throw new Error('표고 자료 인코딩을 확인하세요.')
  const data = atob(url.slice(start + 8))
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  return bytes
}
async function elevation(id: string, detail: boolean) {
  const [bytes, inset] = await Promise.all([packed(id), detail ? packed(id, 'detail/') : undefined])
  return decodeElevation(id, bytes, inset)
}
self.onmessage = async ({ data }: MessageEvent<GenerationJob>) => {
  try {
    const request = data.world.terrain.elevation
    const [grid, surround] =
      request && data.changes.terrain
        ? await Promise.all([
            elevation(request.id, !!request.piedmont?.inset),
            request.surround
              ? packed(request.id, 'surround/').then((bytes) =>
                  decodeElevation(request.id + '-surround', bytes),
                )
              : undefined,
          ])
        : []
    const output = generateParts(data, data.world.render.terrainCells, grid, surround)
    const transfer: Transferable[] = []
    // The surround uses the same buffers. Transfer each one exactly once.
    if (output.noise) transfer.push(output.noise.buffer as ArrayBuffer)
    if (output.terrain)
      transfer.push(
        output.terrain.positions.buffer as ArrayBuffer,
        output.terrain.indices.buffer as ArrayBuffer,
      )
    if (output.terrain?.shelter) transfer.push(output.terrain.shelter.buffer as ArrayBuffer)
    if (output.terrain?.piedmont) {
      const { weights, offsets } = output.terrain.piedmont
      transfer.push(weights.buffer as ArrayBuffer, offsets.buffer as ArrayBuffer)
    }
    if (output.terrain?.reliefDetail) {
      const { uv, texels, levels } = output.terrain.reliefDetail
      transfer.push(uv.buffer as ArrayBuffer, texels.buffer as ArrayBuffer, levels.buffer as ArrayBuffer)
    }
    if (output.terrain?.sandBudget)
      transfer.push(output.terrain.sandBudget.offsets.buffer as ArrayBuffer)
    if (output.terrain?.sandBed) transfer.push(output.terrain.sandBed.samples.buffer as ArrayBuffer)
    if (output.terrain?.crests) transfer.push(output.terrain.crests.buffer as ArrayBuffer)
    if (output.terrain?.runoff) transfer.push(output.terrain.runoff.buffer as ArrayBuffer)
    if (output.terrain?.windShadow) transfer.push(output.terrain.windShadow.buffer as ArrayBuffer)
    if (output.terrain?.branches) transfer.push(output.terrain.branches.buffer as ArrayBuffer)
    self.postMessage(output, { transfer })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
