import { bufferUsage, textureUsage, shaderStage, mapRead } from '../../device/webgpu/flags'
import { describeCapabilities } from '../../device/webgpu/capabilities'
import { fail } from '../../ir/fault'
import { glsl, packUniforms, type LinkedProgram } from '../../shader'
import type { Device, RawFilm } from '../types'
import type { Layers } from './temporal'
import { linkFilter } from './pass'

function rgba(rgb: Float32Array, fourth: Float32Array) {
  const data = new Float32Array(fourth.length * 4)
  for (let i = 0; i < fourth.length; i++) {
    data[4 * i] = rgb[3 * i]
    data[4 * i + 1] = rgb[3 * i + 1]
    data[4 * i + 2] = rgb[3 * i + 2]
    data[4 * i + 3] = fourth[i]
  }
  return data
}

function rgb(data: Float32Array) {
  const result = new Float32Array((data.length / 4) * 3)
  for (let i = 0; i < data.length / 4; i++) {
    result[3 * i] = data[4 * i]
    result[3 * i + 1] = data[4 * i + 1]
    result[3 * i + 2] = data[4 * i + 2]
  }
  return result
}

function pack(raw: RawFilm, input: Layers) {
  const tags = new Float32Array(raw.width * raw.height * 4)
  for (let i = 0; i < raw.instance.length; i++) {
    tags[4 * i] = raw.instance[i]
    tags[4 * i + 1] = raw.material[i]
    if (tags[4 * i] !== raw.instance[i] || tags[4 * i + 1] !== raw.material[i])
      fail('trace.guide', ['output', 'identity', i], 'ID cannot be represented exactly in this pass')
  }
  return [
    rgba(input.direct, input.varianceDirect),
    rgba(input.indirect, input.varianceIndirect),
    rgba(raw.normal, raw.depth),
    rgba(raw.albedo, raw.roughness),
    tags,
  ]
}

export function uniforms(program: LinkedProgram, level: number) {
  const block = program.bindings.find((binding) => binding.kind === 'uniforms')!
  return packUniforms(block.layout, { part_origin: [0, 0, 0], spacing: 1 << level })
}

const fault = (message: string): never => fail('trace.capability', ['output', 'spatial'], message)
function compileWebGPU(device: GPUDevice) {
  const program = linkFilter(describeCapabilities(device.features, device.limits), 'wgsl')
  const { source, entries } = program.wgsl!
  const module = device.createShaderModule({ code: source.code, label: program.label })
  // Texture loads are unfiltered even when float32-filterable isn't advertised.
  const layout = device.createBindGroupLayout({
    entries: program.bindings.map((b, binding) => ({
      binding,
      visibility: shaderStage.fragment,
      ...(b.kind === 'uniforms'
        ? { buffer: {} }
        : { texture: { sampleType: 'unfilterable-float' as const } }),
    })),
  })
  const pipeline = device.createRenderPipeline({
    label: program.label,
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: entries.vertex },
    fragment: {
      module,
      entryPoint: entries.fragment,
      targets: [{ format: 'rgba32float' }, { format: 'rgba32float' }],
    },
  })
  return { program, pipeline, layout }
}
const gpuPrograms = new WeakMap<GPUDevice, ReturnType<typeof compileWebGPU>>()

function spatialProgram(device: GPUDevice) {
  const info = gpuPrograms.get(device) ?? compileWebGPU(device)
  gpuPrograms.set(device, info)
  return info
}

/** The resident view keeps these small immutable blocks across submissions. */
export function spatialUniform(device: GPUDevice, level: number) {
  const values = uniforms(spatialProgram(device).program, level)
  const u = device.createBuffer({
    size: values.byteLength,
    usage: bufferUsage.uniform | bufferUsage.copyTarget,
  })
  device.queue.writeBuffer(u, 0, values as Uint8Array<ArrayBuffer>)
  return u
}

/** Both producers supply [D, I, normalZ, albedoRoughness, identity, nextD, nextI].
 * Swap only the local handles. No history, pass input, or tracing buffer is overwritten. */
export function encodeSpatial(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  planes: readonly GPUTexture[],
  levels: readonly GPUBuffer[],
) {
  const textures = planes.slice()
  if (!levels.length) return textures.slice(0, 2)
  const { program, pipeline, layout } = spatialProgram(device)
  if (textures.length !== 7 || new Set(textures).size !== 7)
    fault('Spatial input and output planes must be distinct')
  for (const u of levels) {
    const group = device.createBindGroup({
      layout,
      entries: program.bindings.map((b, binding) => ({
        binding,
        resource: b.kind === 'texture' ? textures[b.read].createView() : { buffer: u },
      })),
    })
    const pass = encoder.beginRenderPass({
      label: program.label,
      colorAttachments: [5, 6].map((i) => ({
        view: textures[i].createView(),
        loadOp: 'clear' as const,
        storeOp: 'store' as const,
      })),
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
    for (let i = 0; i < 2; i++) [textures[i], textures[i + 5]] = [textures[i + 5], textures[i]]
  }
  return textures.slice(0, 2)
}

async function webgpu(
  device: GPUDevice,
  width: number,
  height: number,
  data: Float32Array[],
  levels: number,
) {
  const resources: (GPUTexture | GPUBuffer)[] = []
  device.pushErrorScope('validation')
  try {
    const size = { width, height },
      rowBytes = Math.ceil((width * 16) / 256) * 256
    const textures = Array.from({ length: 7 }, (_, i) => {
      const t = device.createTexture({
        size,
        format: 'rgba32float',
        usage:
          textureUsage.sampled | textureUsage.target | textureUsage.copyTarget | textureUsage.copySource,
      })
      resources.push(t)
      if (i < data.length)
        device.queue.writeTexture(
          { texture: t },
          data[i] as Float32Array<ArrayBuffer>,
          { bytesPerRow: width * 16 },
          size,
        )
      return t
    })
    const encoder = device.createCommandEncoder()
    const blocks = Array.from({ length: levels }, (_, level) => {
      const u = spatialUniform(device, level)
      resources.push(u)
      return u
    })
    const outputs = encodeSpatial(device, encoder, textures, blocks).map((texture) => {
      const buffer = device.createBuffer({
        size: rowBytes * height,
        usage: bufferUsage.copyTarget | bufferUsage.mapRead,
      })
      resources.push(buffer)
      encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: rowBytes }, size)
      return buffer
    })
    device.queue.submit([encoder.finish()])
    return await Promise.all(
      outputs.map(async (buffer) => {
        await buffer.mapAsync(mapRead)
        const src = new Float32Array(buffer.getMappedRange()),
          out = new Float32Array(width * height * 4)
        for (let y = 0; y < height; y++)
          out.set(src.subarray((y * rowBytes) / 4, (y * rowBytes) / 4 + width * 4), y * width * 4)
        buffer.unmap()
        return out
      }),
    )
  } finally {
    for (const resource of resources) resource.destroy()
    const error = await device.popErrorScope()
    if (error) {
      gpuPrograms.delete(device)
      fault(error.message)
    }
  }
}

async function compileWebGL(gl: WebGL2RenderingContext) {
  const diagnostic = (stage: string, log?: string | null) =>
    fault(
      'WebGL2 ' +
        stage +
        ' (lost=' +
        gl.isContextLost() +
        ', error=0x' +
        gl.getError().toString(16) +
        ') ' +
        (log?.trim() || 'driver returned no info log'),
    )
  if (gl.isContextLost()) diagnostic('lost before spatial compilation')
  if (!gl.getExtension('EXT_color_buffer_float')) diagnostic('RGBA32F colour attachment unavailable')
  // Use only the format involved in the pass. Probing unrelated formats on
  // this already active context would mutate the transport framebuffer state.
  const limit = (key: number) => Number(gl.getParameter(key))
  const units = limit(gl.MAX_TEXTURE_IMAGE_UNITS)
  const colorAttachments = Math.min(limit(gl.MAX_COLOR_ATTACHMENTS), limit(gl.MAX_DRAW_BUFFERS))
  const program = linkFilter(
    {
      backend: 'webgl2',
      supports: [],
      limits: {
        textureSize: limit(gl.MAX_TEXTURE_SIZE),
        textureSize3d: limit(gl.MAX_3D_TEXTURE_SIZE),
        textureLayers: limit(gl.MAX_ARRAY_TEXTURE_LAYERS),
        sampledTextures: units,
        samplers: units,
        storageBuffers: 0,
        storageTextures: 0,
        uniformBytes: limit(gl.MAX_UNIFORM_BLOCK_SIZE),
        storageBytes: 0,
        colorAttachments,
        colorBytes: 16 * colorAttachments,
      },
      formats: { rgba32float: { blend: false, filter: false, store: false, render: true } },
    },
    'glsl',
  )
  const p = gl.createProgram() ?? fault('Could not create denoising program')
  try {
    const { fragment, samplers } = program.glsl!
    // Only gl_FragCoord is consumed. No vertex buffer, varyings or camera.
    const vertex = `#version 300 es
      void main(){
        vec2 xy=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
        gl_Position=vec4(xy*2.-1.,0.,1.);
      }`
    const shaders: WebGLShader[] = []
    try {
      for (const [kind, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment.code],
      ] as const) {
        const shader = gl.createShader(kind) ?? diagnostic('allocate shader')
        shaders.push(shader)
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(p, shader)
      }
      gl.linkProgram(p)
      const parallel = gl.getExtension('KHR_parallel_shader_compile')
      while (parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) {
        if (gl.isContextLost()) diagnostic('context lost during link')
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const details = shaders
          .map((shader, i) =>
            [
              i === 0 ? 'vertex' : 'fragment',
              gl.getShaderSource(shader)?.length,
              gl.getShaderParameter(shader, gl.COMPILE_STATUS),
              gl.getShaderInfoLog(shader),
            ].join(' '),
          )
          .join(' / ')
        diagnostic('spatial link ' + details, gl.getProgramInfoLog(p))
      }
    } finally {
      for (const shader of shaders) gl.deleteShader(shader)
    }
    gl.useProgram(p)
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, glsl.uniformsBlock), 0)
    for (const sampler of samplers) {
      const b = program.bindings.find((b) => b.kind === 'texture' && b.name === sampler.texture)
      if (b?.kind !== 'texture') return fault('Unbound guide ' + sampler.texture)
      gl.uniform1i(gl.getUniformLocation(p, sampler.uniform), b.read)
    }
    return { p, program }
  } catch (error) {
    gl.deleteProgram(p)
    throw error
  }
}
const glPrograms = new WeakMap<WebGL2RenderingContext, Awaited<ReturnType<typeof compileWebGL>>>()
export async function spatialProgramGL(gl: WebGL2RenderingContext) {
  const cached = glPrograms.get(gl)
  if (gl.isContextLost()) fault('Context lost before spatial pass')
  if (cached) return cached
  const info = await compileWebGL(gl)
  gl.canvas.addEventListener('webglcontextlost', () => glPrograms.delete(gl), { once: true })
  glPrograms.set(gl, info)
  return info
}

// The tracer owns this off-screen context. GPU row zero remains row zero during
// upload, fragment filtering, and download. Never flip at an intermediate pass.
async function webgl(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  data: Float32Array[],
  levels: number,
) {
  const { p, program } = await spatialProgramGL(gl)
  const fb = gl.createFramebuffer(),
    block = gl.createBuffer()
  const textures: WebGLTexture[] = []
  try {
    if (!fb || !block) fault('No framebuffer or uniform buffer')
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, block)
    gl.useProgram(p)
    gl.bindVertexArray(null)
    gl.viewport(0, 0, width, height)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.SCISSOR_TEST)
    gl.disable(gl.CULL_FACE)
    gl.colorMask(true, true, true, true)
    gl.activeTexture(gl.TEXTURE0)
    for (let i = 0; i < 7; i++) {
      const t = gl.createTexture() ?? fault('No reconstruction texture')
      textures.push(t)
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height)
      if (data[i]) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, data[i])
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
    for (let level = 0; level < levels; level++) {
      gl.bufferData(gl.UNIFORM_BUFFER, uniforms(program, level), gl.DYNAMIC_DRAW)
      for (let i = 0; i < 5; i++) {
        gl.activeTexture(gl.TEXTURE0 + i)
        gl.bindSampler(i, null)
        gl.bindTexture(gl.TEXTURE_2D, textures[i])
      }
      for (let i = 0; i < 2; i++)
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0 + i,
          gl.TEXTURE_2D,
          textures[5 + i],
          0,
        )
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        fault('Incomplete reconstruction framebuffer')
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      for (let i = 0; i < 2; i++) [textures[i], textures[i + 5]] = [textures[i + 5], textures[i]]
    }
    return [0, 1].map((i) => {
      const data = new Float32Array(width * height * 4)
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, data)
      const code = gl.getError()
      if (code !== gl.NO_ERROR || gl.isContextLost()) fault('Spatial pass failed ' + code)
      return data
    })
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.activeTexture(gl.TEXTURE0)
    gl.deleteFramebuffer(fb)
    gl.deleteBuffer(block)
    for (const t of textures) gl.deleteTexture(t)
  }
}

export async function gpuSpatial(raw: RawFilm, input: Layers, device: Device, levels: number) {
  const planes = pack(raw, input)
  const args = [raw.width, raw.height, planes, levels] as const
  const [direct, indirect] =
    'queue' in device ? await webgpu(device, ...args) : await webgl(device, ...args)
  return { direct: rgb(direct), indirect: rgb(indirect) }
}
