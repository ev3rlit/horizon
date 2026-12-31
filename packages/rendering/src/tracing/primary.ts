import { bufferUsage, textureUsage } from '../device/webgpu/flags'
import { fail } from '../ir/fault'
import type { PackedScene } from './packing'
import { primaryShader } from './kernel/primary'

// One quad per original triangle, shared by every placement of the mesh.
// Sort by authored IDs so equal depth preserves the CPU's first-owner rule.
export function primaryDraws(p: PackedScene) {
  const { scene, geometry } = p
  function leaves(data: Float32Array, root: number, stride: number, take: (row: number) => void) {
    const stack = [root]
    while (stack.length) {
      const k = stack.pop()! * 4
      const left = data[k + 3],
        right = data[k + 7]
      if (left >= 0) stack.push(right, left)
      else for (let i = 0; i < right; i++) take(-1 - left + stride * i)
    }
  }
  const draws: { row: number; first: number; count: number }[] = []
  const groups = new Map<number, { first: number; count: number }>()
  let length = 0
  if (scene[0] >= 0)
    leaves(scene, scene[0], 4, (row) => {
      const root = scene[row * 4 + 3]
      let group = groups.get(root)
      if (!group) {
        let count = 0
        leaves(geometry, root, 1, () => {
          count += 6
        })
        group = { first: length, count }
        groups.set(root, group)
        length += group.count
      }
      draws[scene[row * 4 + 12]] = { row, first: group.first, count: group.count }
    })
  const indices = new Uint32Array(length)
  for (const [root, { first }] of groups) {
    leaves(geometry, root, 1, (face) => {
      const i = 4 * face
      const k = first + 6 * geometry[i + 3]
      indices[k] = i
      indices[k + 1] = i + 1
      indices[k + 2] = i + 2
      indices[k + 3] = i + 2
      indices[k + 4] = i + 1
      indices[k + 5] = i + 3
    })
  }
  return { indices, draws }
}

/** The owner must encode this pass after uploading the same request as transport. */
export async function createPrimary(
  device: GPUDevice,
  p: PackedScene,
  geometry: GPUBuffer,
  scene: GPUBuffer,
  params: GPUBuffer,
) {
  const code = primaryShader(p)
  const { indices, draws } = primaryDraws(p)
  if (indices.byteLength > device.limits.maxBufferSize)
    fail('trace.capability', ['output', 'hybrid'], 'Hybrid index buffer exceeds device capacity')
  const module = device.createShaderModule({ label: 'trace.hybrid', code })
  const format = 'rgba32float'
  const depthStencilFormat = 'depth32float'
  const pipeline = await device.createRenderPipelineAsync({
    label: 'trace.hybrid',
    layout: 'auto',
    vertex: { module, entryPoint: 'project' },
    fragment: { module, entryPoint: 'visibility', targets: [{ format }] },
    depthStencil: { format: depthStencilFormat, depthWriteEnabled: true, depthCompare: 'greater' },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  })
  const bindings = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [geometry, scene, params].map((buffer, binding) => ({ binding, resource: { buffer } })),
  })
  const index = device.createBuffer({
    size: Math.max(4, indices.byteLength),
    usage: bufferUsage.index,
    mappedAtCreation: true,
  })
  let texture: GPUTexture | undefined, depth: GPUTexture | undefined
  try {
    new Uint32Array(index.getMappedRange()).set(indices)
    index.unmap()
    const size = { width: p.sceneHead[4], height: p.sceneHead[5] }
    texture = device.createTexture({
      label: 'trace.primary.hit',
      size,
      format,
      usage: textureUsage.target | textureUsage.sampled | textureUsage.copySource,
    })
    depth = device.createTexture({
      label: 'trace.primary.depth',
      size,
      format: depthStencilFormat,
      usage: textureUsage.target,
    })
    const color = texture.createView(),
      z = depth.createView()
    const bundle = device.createRenderBundleEncoder({ colorFormats: [format], depthStencilFormat })
    bundle.setPipeline(pipeline)
    bundle.setBindGroup(0, bindings)
    bundle.setIndexBuffer(index, 'uint32')
    for (const draw of draws) bundle.drawIndexed(draw.count, 1, draw.first, 0, draw.row)
    const recorded = bundle.finish()
    return {
      texture,
      bytes: index.size + size.width * size.height * 20,
      encode(encoder: GPUCommandEncoder) {
        const pass = encoder.beginRenderPass({
          label: 'trace.hybrid',
          colorAttachments: [
            { view: color, loadOp: 'clear', clearValue: [-1, -1, 0, 0], storeOp: 'store' },
          ],
          depthStencilAttachment: {
            view: z,
            depthLoadOp: 'clear',
            depthClearValue: 0,
            depthStoreOp: 'discard',
          },
        })
        pass.executeBundles([recorded])
        pass.end()
      },
      destroy() {
        index.destroy()
        texture?.destroy()
        depth?.destroy()
      },
    }
  } catch (error) {
    index.destroy()
    texture?.destroy()
    depth?.destroy()
    throw error
  }
}
