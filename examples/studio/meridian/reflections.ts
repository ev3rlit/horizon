// Static probe positions in metres. The two perpendicular office windows
// need different origins. The polished visor sees from the operator's eyes.
export const probeOrigins = [
  [8.22, 1.693, 42.181],
  [12.329, 2.3, 41.097],
  [10.767, 2.252, 43.593],
  [0.994, 2.37, 40.928],
  [37.7, 13.2, 77.9],
  [25.08, 1.38, 53.39],
  [-0.236, 2.54, 42.02],
]
export const probeSize = 256
const plane = probeSize * probeSize
export const reflectionBytes = 8 * 6 * (probeOrigins.length * plane + 1) + 4 * plane
// WebGPU cube face order. In this renderer +Z is forward and +Y is up.
const faces = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]
export function orientProbe(frame: Float32Array, probe: number, side: number, film: number) {
  const [x, y, z] = faces[side]
  frame.set(probeOrigins[probe])
  frame.set(y ? [1, 0, 0, 1] : [z, 0, -x, 1], 4)
  frame.set([0, y ? 0 : 1, -y, 1], 8)
  frame.set([x, y, z, 0], 12)
  frame[23] = probeSize / 2
  frame[film] = frame[film + 1] = 0
  // Zero denotes the main view. The first probe excludes the operator
  // whose helmet surrounds it, including contact darkening below the boots.
  frame[film + 6] = probe + 1
  frame[film + 7] = 0
}
export function reflectionAtlas(device: GPUDevice) {
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
  const format = 'rgba16float'
  const atlas = device.createTexture({
    size: [probeSize, probeSize, 6 * probeOrigins.length],
    usage,
    format,
  })
  // The capture pipeline never samples the atlas it is rendering to.
  const dummy = device.createTexture({ size: [1, 1, 6], usage, format })
  const depth = device
    .createTexture({
      size: [probeSize, probeSize],
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
      format: 'depth32float',
    })
    .createView()
  const targets = Array.from({ length: 6 * probeOrigins.length }, (_, baseArrayLayer) =>
    atlas.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 }),
  )
  return {
    texture: atlas.createView({ dimension: 'cube-array' }),
    fallback: dummy.createView({ dimension: 'cube-array' }),
    begin(cmd: GPUCommandEncoder, index: number) {
      return cmd.beginRenderPass({
        label: 'Local reflection ' + index,
        colorAttachments: [{ view: targets[index], loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: {
          view: depth,
          depthClearValue: 0,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
      })
    },
  }
}
declare const GPUTextureUsage: Record<'RENDER_ATTACHMENT' | 'TEXTURE_BINDING', number>
