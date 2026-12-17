import { buildTerrainPlan, type TerrainInput } from './terrain-plan'

self.onmessage = async ({ data }: MessageEvent<TerrainInput>) => {
  try {
    const pages = await buildTerrainPlan(data)
    const transfer = new Set<ArrayBuffer>()
    for (const { ids, cuts } of pages) {
      transfer.add(ids.buffer as ArrayBuffer)
      for (const indices of cuts) transfer.add(indices.buffer as ArrayBuffer)
    }
    self.postMessage({ pages }, { transfer: [...transfer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
