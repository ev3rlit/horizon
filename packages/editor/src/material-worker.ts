import type { MaterialToolRequest } from '@everlight/rendering/material'
import { createMaterialPreviewTool, materialTool } from '../../../examples/rendering/materials/tool'

const previewTool = createMaterialPreviewTool()

// A superseded request is terminated by the owner, even during synchronous CPU baking.
self.onmessage = async ({ data }: MessageEvent<MaterialToolRequest>) => {
  const evaluate = data.resolution === undefined ? previewTool : materialTool
  const resolutions = data.resolution === undefined ? [32, 112] : [data.resolution]
  for (const resolution of resolutions) {
    const result = await evaluate({ ...data, resolution })
    // Explicit bake clients draw from the packed planes. Transfer ownership of the buffers
    // instead of cloning the complete document and a second full-resolution display image.
    if (
      data.resolution !== undefined &&
      data.action === 'bake' &&
      result.ok &&
      result.value.preview &&
      result.value.planes
    ) {
      const {
        preview: { width, height },
        planes,
        digest,
      } = result.value
      const transfer = planes.flatMap((p) =>
        p instanceof Float32Array && p.buffer instanceof ArrayBuffer ? [p.buffer] : [],
      )
      self.postMessage(
        { result: { ok: true, value: { width, height, planes, digest } }, final: true },
        { transfer },
      )
      return
    }
    self.postMessage({ result, final: resolution === resolutions.at(-1) || !result.ok })
    if (!result.ok) break
  }
}
