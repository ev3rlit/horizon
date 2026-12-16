import type * as T from 'three/webgpu'

export function renderTo(gpu: T.WebGPURenderer, target: T.RenderTarget, draw: () => void) {
  const previous = gpu.getRenderTarget()
  const face = gpu.getActiveCubeFace()
  const level = gpu.getActiveMipmapLevel()
  try {
    gpu.setRenderTarget(target)
    draw()
  } finally {
    gpu.setRenderTarget(previous, face, level)
  }
}

// RenderPipeline temporarily disables output conversion and XR. r187 only
// restores those flags on success. A failed live shader must not affect the
// previous stage when the runtime rolls back.
export function present(gpu: T.WebGPURenderer, pipeline: Pick<T.RenderPipeline, 'render'>) {
  const tone = gpu.toneMapping
  const color = gpu.outputColorSpace
  const xr = gpu.xr.enabled
  const target = gpu.getRenderTarget()
  const face = gpu.getActiveCubeFace()
  const level = gpu.getActiveMipmapLevel()
  try {
    pipeline.render()
  } catch (cause) {
    gpu.toneMapping = tone
    gpu.outputColorSpace = color
    gpu.xr.enabled = xr
    gpu.setRenderTarget(target, face, level)
    throw cause
  }
}
