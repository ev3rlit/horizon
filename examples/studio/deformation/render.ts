import type { DeformationField } from '../../../packages/terrain-deformation/src/index'
import { createDeformationMap, deformationWGSL } from '../../../packages/terrain-deformation/src/webgpu'
import { groundScans } from '../meridian/sand'
import shader from './ground.wgsl?raw'

const columns = 288,
  rows = 384
function lattice() {
  const indices = new Uint32Array(columns * rows * 6)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const a = row * (columns + 1) + col,
        b = a + columns + 1
      indices.set([a, b, a + 1, a + 1, b, b + 1], (row * columns + col) * 6)
    }
  }
  return indices
}

export function projection(canvas: HTMLCanvasElement, low: boolean) {
  const aspect = canvas.clientWidth / (3 * canvas.clientHeight)
  const width = Math.max(0.48, aspect * 1.16)
  const sine = low ? 0.51 : 0.84
  return { width, height: width / aspect, sine, cosine: Math.sqrt(1 - sine * sine) }
}

export async function renderer(
  canvas: HTMLCanvasElement,
  fields: DeformationField[],
  fail: (error: string) => void,
) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw new Error('WebGPU를 지원하는 Chrome에서 이 파일을 열어 주세요.')
  const device = await adapter.requestDevice()
  device.onuncapturederror = (e) => fail(e.error.message)
  void device.lost.then((info) => {
    if (info.reason !== 'destroyed') fail('GPU 연결이 끊어졌습니다. 페이지를 새로고침해 주세요.')
  })
  const context = canvas.getContext('webgpu') as GPUCanvasContext
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format, alphaMode: 'opaque' })
  const module = device.createShaderModule({ code: shader + deformationWGSL() })
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'terrain' },
    fragment: { module, entryPoint: 'shade', targets: [{ format }] },
    depthStencil: { format: 'depth24plus', depthCompare: 'less', depthWriteEnabled: true },
  })
  const [sand, clay] = await groundScans(
    device,
    GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  )
  const filter = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  })
  const indices = lattice()
  const index = device.createBuffer({
    size: indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  })
  device.queue.writeBuffer(index, 0, indices)
  const plates = await Promise.all(
    fields.map(async (field) => {
      const map = await createDeformationMap(device, field, 640)
      const buffer = device.createBuffer({
        size: 48,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      })
      const settings = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: sand.createView() },
          { binding: 2, resource: clay.createView() },
          { binding: 3, resource: filter },
        ],
      })
      const state = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(1),
        entries: map.entries(),
      })
      return { map, buffer, settings, state }
    }),
  )
  let depth: GPUTexture | undefined
  return {
    draw(mode: number, low: boolean, cursor?: { x: number; z: number }) {
      const { width, height, sine, cosine } = projection(canvas, low)
      const scale = Math.min(
        devicePixelRatio,
        Math.sqrt(3400000 / (canvas.clientWidth * canvas.clientHeight)),
      )
      const w = Math.max(1, Math.round((canvas.clientWidth * scale) / 3)),
        h = Math.max(1, Math.round(canvas.clientHeight * scale))
      if (!depth || w * 3 !== canvas.width || h !== canvas.height) {
        canvas.width = w * 3
        canvas.height = h
        depth?.destroy()
        depth = device.createTexture({
          size: [w * 3, h],
          format: 'depth24plus',
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        })
      }
      const encoder = device.createCommandEncoder()
      for (const { map } of plates) map.encode(encoder, 0, 0)
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: [0, 0, 0, 1],
          },
        ],
        depthStencilAttachment: {
          view: depth.createView(),
          depthLoadOp: 'clear',
          depthClearValue: 1,
          depthStoreOp: 'discard',
        },
      })
      pass.setPipeline(pipeline)
      pass.setIndexBuffer(index, 'uint32')
      plates.forEach(({ settings, state, buffer }, i) => {
        device.queue.writeBuffer(
          buffer,
          0,
          new Float32Array([
            width,
            height,
            sine,
            cosine,
            columns,
            rows,
            i,
            mode,
            cursor?.x ?? 100,
            cursor?.z ?? 100,
            width / w,
            0,
          ]),
        )
        pass.setViewport(i * w, 0, w, h, 0, 1)
        pass.setScissorRect(i * w, 0, w, h)
        pass.setBindGroup(0, settings)
        pass.setBindGroup(1, state)
        pass.drawIndexed(indices.length)
      })
      pass.end()
      device.queue.submit([encoder.finish()])
    },
    destroy() {
      for (const { map, buffer } of plates) {
        map.destroy()
        buffer.destroy()
      }
      depth?.destroy()
      index.destroy()
      sand.destroy()
      clay.destroy()
      device.destroy()
    },
  }
}

declare const GPUBufferUsage: Record<'UNIFORM' | 'INDEX' | 'COPY_DST', number>
declare const GPUTextureUsage: Record<'RENDER_ATTACHMENT' | 'TEXTURE_BINDING' | 'COPY_DST', number>
