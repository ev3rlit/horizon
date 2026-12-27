import { stride, type Pixels, type DeviceCanvas, type SurfaceOptions } from './gpu-packet.js'
import { depthAllowance } from './spatial.js'

const shader = `
struct Raster {
 @builtin(position) vertex: vec4f,
 @location(0) projected: vec4f,
 @location(1) color: vec4f,
 @location(2) local: vec4f,
 @location(3) region: vec4f
}
@vertex fn vs(@location(0) clip:vec4f,@location(1) tint:vec4f,@location(2) uvxy:vec4f,@location(3) bounds:vec4f)->Raster{
 return Raster(clip,clip,tint,uvxy,bounds);
}
@group(0) @binding(0) var paintSampler:sampler;
@group(0) @binding(1) var paint:texture_2d<f32>;
@group(0) @binding(2) var depthField:texture_2d<u32>;
@fragment fn fs(v:Raster)->@location(0) vec4f{
 if(any(v.local.zw<v.region.xy)||any(v.local.zw>=v.region.zw)){discard;}
 let ndc=v.projected.xyz/v.projected.w;
 let p=ndc.xy*vec2f(0.5,-0.5)+0.5;
 let extent=textureDimensions(depthField);
 let scene=bitcast<f32>(textureLoad(depthField,vec2i(p*vec2f(extent)),0).r);
 if(!(scene>=0.0&&scene<=1.0&&ndc.z+${depthAllowance}>=scene)){discard;}
 let c=v.color*textureSampleLevel(paint,paintSampler,v.local.xy,0.0);
 return vec4f(c.rgb*c.a,c.a);
}`

export async function nativeSurface(
  canvas: HTMLCanvasElement,
  options: SurfaceOptions,
): Promise<DeviceCanvas> {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) throw Error('ui.unsupported.webgpu')
  const timing = adapter.features.has('timestamp-query')
  const device = await adapter.requestDevice({ requiredFeatures: timing ? ['timestamp-query'] : [] })
  const ctx = canvas.getContext('webgpu') as GPUCanvasContext | null
  if (!ctx) {
    device.destroy()
    throw Error('ui.unsupported.webgpu')
  }
  const format = navigator.gpu.getPreferredCanvasFormat()
  let closed = false
  let lost = false
  device.lost.then((info) => {
    lost = true
    if (!closed) options.onLoss?.(info.message)
  })
  const module = device.createShaderModule({ code: shader })
  const blend = { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const
  let pipeline: GPURenderPipeline
  try {
    pipeline = await device.createRenderPipelineAsync({
      label: 'Everlight UI',
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: stride * 4,
            attributes: [0, 1, 2, 3].map((shaderLocation) => ({
              shaderLocation,
              offset: shaderLocation * 16,
              format: 'float32x4',
            })),
          },
        ],
      },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{ format, blend: { color: blend, alpha: blend } }],
      },
    })
    ctx.configure({ device, format, alphaMode: 'premultiplied' })
  } catch (error) {
    closed = true
    device.destroy()
    throw error
  }
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  // Values use the WebGPU buffer and texture usage flags, also supported in workers.
  const texture = (width: number, height: number, fmt: GPUTextureFormat) =>
    device.createTexture({ size: [width, height], format: fmt, usage: 0x02 | 0x04 })
  const textures = new Map<Pixels, GPUTexture>()
  const queries = timing ? device.createQuerySet({ type: 'timestamp', count: 2 }) : undefined
  const result = timing ? device.createBuffer({ size: 16, usage: 0x200 | 0x04 }) : undefined
  const mapped = timing ? device.createBuffer({ size: 16, usage: 0x08 | 0x01 }) : undefined
  let vertices: GPUBuffer | undefined
  let field: GPUTexture | undefined
  return {
    adapter: [
      adapter.info.vendor,
      adapter.info.architecture,
      adapter.info.description,
      adapter.info.isFallbackAdapter ? 'fallback' : '',
    ]
      .join(' ')
      .trim(),
    async submit(packet) {
      if (lost || closed) throw Error('ui.gpu.lost')
      const { vertices: data, commands, width, height, depth } = packet
      const start = performance.now()
      let uploadBytes = data.byteLength + depth.byteLength
      if (!vertices || vertices.size < data.byteLength) {
        vertices?.destroy()
        vertices = device.createBuffer({ size: Math.max(4096, data.byteLength), usage: 0x20 | 0x08 })
      }
      if (data.length) device.queue.writeBuffer(vertices, 0, data as Float32Array<ArrayBuffer>)
      if (!field || field.width !== width || field.height !== height) {
        field?.destroy()
        field = texture(width, height, 'r32uint')
      }
      device.queue.writeTexture(
        { texture: field },
        depth as Float32Array<ArrayBuffer>,
        { bytesPerRow: width * 4 },
        [width, height],
      )
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: ctx.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: [0, 0, 0, 0],
          },
        ],
        ...(queries && commands.length
          ? {
              timestampWrites: {
                querySet: queries,
                beginningOfPassWriteIndex: 0,
                endOfPassWriteIndex: 1,
              },
            }
          : {}),
      })
      pass.setPipeline(pipeline)
      pass.setVertexBuffer(0, vertices)
      const fieldView = field.createView()
      for (const { image, start, count } of commands) {
        let handle = textures.get(image)
        if (!handle) {
          handle = texture(image.width, image.height, 'rgba8unorm')
          device.queue.writeTexture({ texture: handle }, image.data, { bytesPerRow: image.width * 4 }, [
            image.width,
            image.height,
          ])
          textures.set(image, handle)
          uploadBytes += image.data.byteLength
        }
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: sampler },
              { binding: 1, resource: handle.createView() },
              { binding: 2, resource: fieldView },
            ],
          }),
        )
        pass.draw(count, 1, start, 0)
      }
      pass.end()
      if (queries && result && mapped && commands.length) {
        encoder.resolveQuerySet(queries, 0, 2, result, 0)
        encoder.copyBufferToBuffer(result, 0, mapped, 0, 16)
      }
      device.queue.submit([encoder.finish()])
      const cpuSubmitMs = performance.now() - start
      await device.queue.onSubmittedWorkDone()
      if (lost) throw Error('ui.gpu.lost')
      let deviceMs: number | null = null
      let deviceStatus = 'unavailable'
      if (mapped && commands.length) {
        await mapped.mapAsync(1)
        try {
          const [begin, end] = new BigUint64Array(mapped.getMappedRange())
          const ns = Number(end - begin)
          if (
            begin > 0n &&
            Number.isSafeInteger(ns) &&
            ns > 0 &&
            ns <= 1e6 * (performance.now() - start + 1)
          ) {
            deviceMs = ns / 1e6
            deviceStatus = 'measured'
          } else deviceStatus = 'invalid:' + ns
        } finally {
          mapped.unmap()
        }
      }
      while (textures.size > 256) {
        const oldest = textures.keys().next().value!
        textures.get(oldest)!.destroy()
        textures.delete(oldest)
      }
      return { cpuSubmitMs, deviceMs, deviceStatus, draws: commands.length, uploadBytes }
    },
    close() {
      if (closed) return
      closed = true
      for (const handle of textures.values()) handle.destroy()
      textures.clear()
      vertices?.destroy()
      field?.destroy()
      queries?.destroy()
      mapped?.destroy()
      result?.destroy()
      ctx.unconfigure()
      device.destroy()
    },
  }
}
