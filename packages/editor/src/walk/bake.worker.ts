import {
  bakeMaterial,
  createMaterialGraph,
  surface,
  type MaterialGraphFile,
  materialInputDefaults,
} from '@everlight/rendering/material'
import { functions, functionPalette } from '../../../../examples/rendering/materials/recipes'
import {
  packTile,
  coatSize,
  sizeOf,
  type FinishId,
} from '../../../../examples/rendering/materials/courtyard/surfaces'
self.onmessage = ({
  data,
}: {
  data: { source: MaterialGraphFile; inputs: Record<string, number> } & (
    { placement: true; digest: string } | { placement?: false; extent: number }
  )
}) => {
  try {
    const graph = createMaterialGraph({ source: data.source, functions, palette: functionPalette })
    const { out, valid, digest, plan } = graph.read()
    if (!out || !valid || !plan) throw Error('최종 표면 연결을 확인하세요.')
    const extentM = data.placement ? data.source.catalog?.extentM : ([data.extent, data.extent] as const)
    if (!extentM || (data.placement && digest !== data.digest))
      throw Error('재료 판 또는 치수를 확인하세요.')
    // The courtyard adds rain to dry declarations. Preserve an author's own
    // weather response whenever the graph already has that input.
    const wetSurface =
      data.placement && !plan.steps.some((s) => s.reads.includes('weather.rain'))
        ? surface.wet(plan.surface, 1)
        : undefined
    const full = data.placement ? coatSize : sizeOf(data.source.source.id as FinishId)
    for (const width of new Set([coatSize, full])) {
      const bake = (rain: number) => {
        const grid = {
          width,
          height: width,
          extentM,
          inputs: { ...materialInputDefaults, ...data.inputs, 'weather.rain': rain },
        }
        if (rain && wetSurface) return packTile(bakeMaterial(wetSurface, grid))
        const tile = graph.inspect(out.ref, out.port, grid)
        if (!tile.ok) throw Error(tile.error.message ?? tile.error.code)
        return packTile(tile.value)
      }
      const { color, physical } = bake(0),
        wet = bake(1).color
      self.postMessage(
        { width, color, physical, wet, preview: width !== full, ...(data.placement && { digest }) },
        { transfer: [color.buffer, physical.buffer, wet.buffer] },
      )
    }
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
