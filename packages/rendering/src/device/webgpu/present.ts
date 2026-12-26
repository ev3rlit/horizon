import { DeviceFault } from '../shared'
import { shaderStage } from './flags'

const code = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var filtering: sampler;
struct Corner { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Corner {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return Corner(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}
@fragment fn fragment(corner: Corner) -> @location(0) vec4f {
  return vec4f(textureSampleLevel(source, filtering, corner.uv, 0.0).rgb, 1.0);
}`

export type Surface = Readonly<{
  context: GPUCanvasContext
  pipeline: GPURenderPipeline
  layout: GPUBindGroupLayout
}>

/** Connects a canvas to a device. The canvas has a format of its own, so showing a texture
 * is a draw and not a copy. */
export async function createSurface(
  device: GPUDevice,
  canvas: HTMLCanvasElement | OffscreenCanvas,
): Promise<Surface> {
  const context = canvas.getContext('webgpu') as GPUCanvasContext | null
  if (!context)
    throw new DeviceFault('surface', ['canvas'], 'The canvas already belongs to another graphics API')
  const format = navigator.gpu.getPreferredCanvasFormat()
  // Alpha of the final image has no meaning; without this a page would shine through.
  context.configure({ device, format, alphaMode: 'opaque', colorSpace: 'srgb' })
  const layout = device.createBindGroupLayout({
    label: 'present',
    entries: [
      { binding: 0, visibility: shaderStage.fragment, texture: { sampleType: 'float' } },
      { binding: 1, visibility: shaderStage.fragment, sampler: { type: 'filtering' } },
    ],
  })
  const module = device.createShaderModule({ label: 'present', code })
  const pipeline = await device.createRenderPipelineAsync({
    label: 'present',
    layout: device.createPipelineLayout({ label: 'present', bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vertex' },
    fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
  })
  return { context, pipeline, layout }
}
