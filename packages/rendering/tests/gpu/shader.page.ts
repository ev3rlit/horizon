/** Runs linked programs with the plainest possible WebGPU and WebGL 2 code, so that a
 * difference between the two can only come from the shaders. */
import type { Sampler } from '../../src/ir/types'
import { glsl, type Binding, type LinkedProgram } from '../../src/shader/types'

export type TestTexture = Readonly<{
  format: 'rgba8unorm' | 'rgba32float' | 'rgba32uint' | 'depth16unorm'
  shape: '2d' | '2d-array' | '3d' | 'cube'
  width: number
  height: number
  depth: number
  /** Texels of every mip, all layers in a row, rows from the top. */
  mips: readonly (readonly number[])[]
}>
export type Job = Readonly<{
  program: LinkedProgram
  width: number
  height: number
  uniforms: readonly number[]
  view: readonly number[]
  textures: Readonly<Record<string, TestTexture>>
  /** u32 words. */
  buffers: Readonly<Record<string, readonly number[]>>
  raster?: Readonly<{
    count: number
    instances?: number
    cull?: 'back' | 'front' | 'none'
    /** Draws with a depth buffer cleared to 0 and `greater-equal`. */
    depth?: boolean
    /** Values of `draw.index`, one draw for each. */
    draws?: readonly number[]
    vertices?: Readonly<{
      stride: number
      bytes: readonly number[]
      attributes: readonly Readonly<{
        location: number
        offset: number
        type: 'f32' | 'u32'
        size: number
      }>[]
    }>
    clipControl?: boolean
  }>
}>

const size = (extent: number, mip: number) => Math.max(1, extent >> mip)
function typed(format: TestTexture['format'], data: readonly number[]) {
  if (format === 'rgba8unorm') return new Uint8Array(data)
  if (format === 'rgba32uint') return new Uint32Array(data)
  if (format === 'depth16unorm') return new Uint16Array(data)
  return new Float32Array(data)
}
const texelBytes = { rgba8unorm: 4, rgba32float: 16, rgba32uint: 16, depth16unorm: 2 }

let shared: Promise<GPUDevice> | undefined
async function webgpuDevice() {
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) throw new Error('This Chrome has no WebGPU adapter')
  const features = ['float32-filterable'].filter((name) =>
    adapter.features.has(name),
  ) as GPUFeatureName[]
  return adapter.requestDevice({ requiredFeatures: features })
}

async function wgslModule(program: LinkedProgram) {
  const device = await (shared ??= webgpuDevice())
  const { source } = program.wgsl!
  const module = device.createShaderModule({ code: source.code })
  const problems = (await module.getCompilationInfo()).messages
  if (problems.length)
    throw new Error(
      problems
        .map((item) => {
          const from = source.lines[item.lineNum - 1]
          return `${program.label} ${item.type} ${from?.origin}:${from?.line} ${item.message}\n${source.code.split('\n')[item.lineNum - 1]}`
        })
        .join('\n'),
    )
  return { device, module }
}

/** Runs a compute pass over storage buffers and returns the words they hold afterwards. */
async function simulate(
  job: Pick<Job, 'program' | 'uniforms' | 'buffers'> & Readonly<{ groups: number }>,
): Promise<Record<string, Uint32Array>> {
  const { program } = job
  const { device, module } = await wgslModule(program)
  device.pushErrorScope('validation')
  const entryPoint = program.wgsl!.entries.compute!
  const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint } })
  const written: Record<string, GPUBuffer> = {}
  const entries = program.bindings.map((item, binding) => {
    const data =
      item.kind === 'uniforms'
        ? new Uint8Array(job.uniforms)
        : new Uint32Array(job.buffers['name' in item ? item.name : ''])
    const buffer = device.createBuffer({ size: data.byteLength, usage: 4 | 8 | 64 | 128 })
    device.queue.writeBuffer(buffer, 0, data)
    if (item.kind === 'storageBuffer') written[item.name] = buffer
    return { binding, resource: { buffer } }
  })
  const encoder = device.createCommandEncoder()
  const pass = encoder.beginComputePass()
  pass.setPipeline(pipeline)
  pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }))
  pass.dispatchWorkgroups(job.groups)
  pass.end()
  const reads = Object.entries(written).map(([name, buffer]) => {
    const read = device.createBuffer({ size: buffer.size, usage: 1 | 8 })
    encoder.copyBufferToBuffer(buffer, 0, read, 0, buffer.size)
    return [name, read] as const
  })
  device.queue.submit([encoder.finish()])
  const error = await device.popErrorScope()
  if (error) throw new Error(`${program.label}: ${error.message}`)
  const result: Record<string, Uint32Array> = {}
  for (const [name, read] of reads) {
    await read.mapAsync(1)
    result[name] = new Uint32Array(read.getMappedRange()).slice()
  }
  return result
}

/** Compiles a program in the language it is printed in, and throws what the browser says. */
async function compile(program: LinkedProgram): Promise<void> {
  if (program.wgsl) await wgslModule(program)
  if (program.glsl) glProgram(program)
}

async function webgpu(job: Job): Promise<Float32Array> {
  const { program, width, height, raster } = job
  const { entries } = program.wgsl!
  const { device, module } = await wgslModule(program)
  device.pushErrorScope('validation')
  const target = device.createTexture({
    size: [width, height],
    format: 'rgba32float',
    usage: 1 | 8 | 16,
  })
  const upload = (bytes: Uint8Array<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: Math.max(16, bytes.byteLength), usage: usage | 8 })
    device.queue.writeBuffer(buffer, 0, bytes)
    return buffer
  }
  const texture = (item: TestTexture) => {
    const { format, shape, width, height, depth, mips } = item
    const made = device.createTexture({
      format,
      size: [width, height, depth],
      dimension: shape === '3d' ? '3d' : '2d',
      mipLevelCount: mips.length,
      usage: 2 | 4,
    })
    mips.forEach((data, mip) => {
      const extent = [size(width, mip), size(height, mip), shape === '3d' ? size(depth, mip) : depth]
      const layout = { bytesPerRow: extent[0] * texelBytes[format], rowsPerImage: extent[1] }
      device.queue.writeTexture({ texture: made, mipLevel: mip }, typed(format, data), layout, extent)
    })
    return made.createView({ dimension: shape })
  }
  const bytes = (data: readonly number[]) => new Uint8Array(new Uint8Array(data))
  const resource = (binding: Binding, index: number): GPUBindingResource => {
    switch (binding.kind) {
      case 'view':
        return { buffer: upload(bytes(job.view), 64) }
      case 'uniforms':
        return { buffer: upload(bytes(job.uniforms), 64) }
      case 'draw':
        return { buffer: upload(new Uint8Array(new Uint32Array([index]).buffer), 64) }
      case 'texture':
        return texture(job.textures[binding.name])
      case 'sampler':
        return device.createSampler(samplerDescriptor(binding.sampler))
      case 'buffer':
        return { buffer: upload(new Uint8Array(new Uint32Array(job.buffers[binding.name]).buffer), 128) }
      case 'storageTexture':
        return target.createView()
      case 'storageBuffer':
        throw new Error('not used here')
    }
  }
  const group = (pipeline: GPUComputePipeline | GPURenderPipeline, index: number) =>
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: program.bindings.map((item, binding) => ({ binding, resource: resource(item, index) })),
    })
  const encoder = device.createCommandEncoder()
  if (entries.compute) {
    const pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module, entryPoint: entries.compute },
    })
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group(pipeline, 0))
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8))
    pass.end()
  } else {
    const vertices = raster?.vertices
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: entries.vertex!,
        buffers: vertices
          ? [
              {
                arrayStride: vertices.stride,
                attributes: vertices.attributes.map(({ location, offset, type, size }) => ({
                  shaderLocation: location,
                  offset,
                  format:
                    `${type === 'f32' ? 'float32' : 'uint32'}${size > 1 ? `x${size}` : ''}` as 'float32x2',
                })),
              },
            ]
          : [],
      },
      fragment: { module, entryPoint: entries.fragment!, targets: [{ format: 'rgba32float' }] },
      primitive: { cullMode: raster?.cull ?? 'none', frontFace: 'ccw' },
      ...(raster?.depth && {
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
      }),
    })
    const depth =
      raster?.depth && device.createTexture({ size: [width, height], format: 'depth32float', usage: 16 })
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
      ],
      ...(depth && {
        depthStencilAttachment: {
          view: depth.createView(),
          depthClearValue: 0,
          depthLoadOp: 'clear' as const,
          depthStoreOp: 'store' as const,
        },
      }),
    })
    pass.setPipeline(pipeline)
    if (vertices) pass.setVertexBuffer(0, upload(bytes(vertices.bytes), 32))
    for (const index of raster?.draws ?? [0]) {
      if (program.bindings.length) pass.setBindGroup(0, group(pipeline, index))
      pass.draw(raster?.count ?? 3, raster?.instances ?? 1)
    }
    pass.end()
  }
  const rowBytes = Math.ceil((width * 16) / 256) * 256
  const read = device.createBuffer({ size: rowBytes * height, usage: 1 | 8 })
  encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: rowBytes }, [
    width,
    height,
  ])
  device.queue.submit([encoder.finish()])
  const error = await device.popErrorScope()
  if (error) throw new Error(`${program.label}: ${error.message}`)
  await read.mapAsync(1)
  const all = new Float32Array(read.getMappedRange())
  const pixels = new Float32Array(width * height * 4)
  for (let y = 0; y < height; y++)
    pixels.set(all.subarray((y * rowBytes) / 4, (y * rowBytes) / 4 + width * 4), y * width * 4)
  read.unmap()
  return pixels
}

const samplerDescriptor = (sampler: Sampler): GPUSamplerDescriptor => {
  const address = { clamp: 'clamp-to-edge', repeat: 'repeat', mirror: 'mirror-repeat' } as const
  const mode = address[sampler.address ?? 'clamp']
  return {
    addressModeU: mode,
    addressModeV: mode,
    addressModeW: mode,
    magFilter: sampler.filter ?? 'nearest',
    minFilter: sampler.filter ?? 'nearest',
    mipmapFilter: sampler.mip ?? 'nearest',
    ...(sampler.compare && { compare: sampler.compare }),
  }
}

let context: WebGL2RenderingContext | undefined
const glContext = () => (context ??= document.createElement('canvas').getContext('webgl2')!)
function glProgram(program: LinkedProgram, clip = false): WebGLProgram {
  const gl = glContext()
  const compile = (type: number, code: string) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    const log = gl.getShaderInfoLog(shader)?.replace(/\0/g, '').trim()
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) || log)
      throw new Error(`${program.label}: ${log}\n${code}`)
    return shader
  }
  const { vertex, fragment } = program.glsl!
  const linked = gl.createProgram()
  const vertexCode = clip ? vertex.code.replace(glsl.depthRemap, glsl.depthDirect) : vertex.code
  gl.attachShader(linked, compile(gl.VERTEX_SHADER, vertexCode))
  gl.attachShader(linked, compile(gl.FRAGMENT_SHADER, fragment.code))
  gl.linkProgram(linked)
  if (!gl.getProgramParameter(linked, gl.LINK_STATUS))
    throw new Error(`${program.label}: ${gl.getProgramInfoLog(linked)}`)
  return linked
}
function webgl2(job: Job): Float32Array {
  const { program, width, height, raster } = job
  const { samplers } = program.glsl!
  const gl = glContext()
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('No float render targets')
  gl.getExtension('OES_texture_float_linear')
  gl.getExtension('WEBGL_provoking_vertex')?.provokingVertexWEBGL(0x8e4d)
  const clip = raster?.clipControl ? gl.getExtension('EXT_clip_control') : null
  if (raster?.clipControl && !clip) throw new Error('No clip control')
  const linked = glProgram(program, clip !== null)
  gl.useProgram(linked)

  const block = (name: string, point: number, data: readonly number[]) => {
    const index = gl.getUniformBlockIndex(linked, name)
    if (index === gl.INVALID_INDEX) return
    gl.uniformBlockBinding(linked, index, point)
    gl.bindBufferBase(gl.UNIFORM_BUFFER, point, gl.createBuffer())
    gl.bufferData(gl.UNIFORM_BUFFER, new Uint8Array(data), gl.STATIC_DRAW)
  }
  block(glsl.viewBlock, 0, job.view)
  block(glsl.uniformsBlock, 1, job.uniforms)
  samplers.forEach(({ uniform, texture, sampler }, unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    const words = job.buffers[texture]
    if (words) bufferTexture(gl, words)
    else testTexture(gl, job.textures[texture])
    const binding = program.bindings.find((item) => item.kind === 'sampler' && item.name === sampler)
    gl.bindSampler(unit, glSampler(gl, binding?.kind === 'sampler' ? binding.sampler : {}))
    gl.uniform1i(gl.getUniformLocation(linked, uniform), unit)
  })

  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
  gl.activeTexture(gl.TEXTURE0 + 15)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height)
  const target = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0)
  if (raster?.depth) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, gl.createRenderbuffer())
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, width, height)
    const depth = gl.getParameter(gl.RENDERBUFFER_BINDING) as WebGLRenderbuffer
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
  }
  gl.viewport(0, 0, width, height)
  gl.clearColor(0, 0, 0, 0)
  gl.clearDepth(0)
  gl.depthMask(true)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  if (raster?.depth) gl.enable(gl.DEPTH_TEST)
  else gl.disable(gl.DEPTH_TEST)
  gl.depthFunc(gl.GEQUAL)
  gl.frontFace(gl.CW)
  if (raster?.cull === 'back' || raster?.cull === 'front') {
    gl.enable(gl.CULL_FACE)
    gl.cullFace(raster.cull === 'back' ? gl.BACK : gl.FRONT)
  } else gl.disable(gl.CULL_FACE)
  clip?.clipControlEXT(clip.LOWER_LEFT_EXT, clip.ZERO_TO_ONE_EXT)
  gl.bindVertexArray(gl.createVertexArray())
  if (raster?.vertices) {
    const { stride, bytes, attributes } = raster.vertices
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(bytes), gl.STATIC_DRAW)
    for (const { location, offset, type, size } of attributes) {
      gl.enableVertexAttribArray(location)
      if (type === 'f32') gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset)
      else gl.vertexAttribIPointer(location, size, gl.UNSIGNED_INT, stride, offset)
    }
  }
  const drawIndex = gl.getUniformLocation(linked, glsl.drawIndex)
  for (const index of raster?.draws ?? [0]) {
    if (drawIndex) gl.uniform1ui(drawIndex, index)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, raster?.count ?? 3, raster?.instances ?? 1)
  }
  clip?.clipControlEXT(clip.LOWER_LEFT_EXT, clip.NEGATIVE_ONE_TO_ONE_EXT)
  const pixels = new Float32Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels)
  const error = gl.getError()
  if (error) throw new Error(`${program.label}: WebGL error 0x${error.toString(16)}`)
  return pixels
}

function glSampler(gl: WebGL2RenderingContext, sampler: Sampler) {
  const made = gl.createSampler()!
  const address = { clamp: gl.CLAMP_TO_EDGE, repeat: gl.REPEAT, mirror: gl.MIRRORED_REPEAT }
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.samplerParameteri(made, axis, address[sampler.address ?? 'clamp'])
  const linear = sampler.filter === 'linear'
  const minify = {
    nearest: linear ? gl.LINEAR_MIPMAP_NEAREST : gl.NEAREST_MIPMAP_NEAREST,
    linear: linear ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_LINEAR,
  }
  gl.samplerParameteri(made, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
  gl.samplerParameteri(made, gl.TEXTURE_MIN_FILTER, minify[sampler.mip ?? 'nearest'])
  if (sampler.compare) {
    const compare = {
      less: gl.LESS,
      'less-equal': gl.LEQUAL,
      greater: gl.GREATER,
      'greater-equal': gl.GEQUAL,
    }
    gl.samplerParameteri(made, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.samplerParameteri(made, gl.TEXTURE_COMPARE_FUNC, compare[sampler.compare])
  }
  return made
}

function bufferTexture(gl: WebGL2RenderingContext, words: readonly number[]) {
  const texels = Math.ceil(words.length / 4)
  const height = Math.ceil(texels / glsl.bufferRow)
  const data = new Uint32Array(glsl.bufferRow * height * 4)
  data.set(words)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, glsl.bufferRow, height)
  gl.texSubImage2D(
    gl.TEXTURE_2D,
    0,
    0,
    0,
    glsl.bufferRow,
    height,
    gl.RGBA_INTEGER,
    gl.UNSIGNED_INT,
    data,
  )
}

function testTexture(gl: WebGL2RenderingContext, item: TestTexture) {
  const { format, shape, width, height, depth, mips } = item
  const [internal, external, type] = {
    rgba8unorm: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
    rgba32float: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
    rgba32uint: [gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT],
    depth16unorm: [gl.DEPTH_COMPONENT16, gl.DEPTH_COMPONENT, gl.UNSIGNED_SHORT],
  }[format]
  const target = {
    '2d': gl.TEXTURE_2D,
    '2d-array': gl.TEXTURE_2D_ARRAY,
    '3d': gl.TEXTURE_3D,
    cube: gl.TEXTURE_CUBE_MAP,
  }[shape]
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.bindTexture(target, gl.createTexture())
  const flat = shape === '2d' || shape === 'cube'
  if (flat) gl.texStorage2D(target, mips.length, internal, width, height)
  else gl.texStorage3D(target, mips.length, internal, width, height, depth)
  mips.forEach((data, mip) => {
    const [w, h, d] = [size(width, mip), size(height, mip), shape === '3d' ? size(depth, mip) : depth]
    const all = typed(format, data)
    if (!flat) return gl.texSubImage3D(target, mip, 0, 0, 0, w, h, d, external, type, all)
    const count = all.length / d
    for (let face = 0; face < d; face++) {
      const side = shape === 'cube' ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : target
      gl.texSubImage2D(
        side,
        mip,
        0,
        0,
        w,
        h,
        external,
        type,
        all.subarray(face * count, (face + 1) * count),
      )
    }
  })
}

declare global {
  var shaderPage: {
    webgpu: typeof webgpu
    webgl2: typeof webgl2
    simulate: typeof simulate
    compile: typeof compile
  }
}
globalThis.shaderPage = { webgpu, webgl2, simulate, compile }
