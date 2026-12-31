/** API specific transport lives here. The generated intersection and lighting program,
 * sample addressing, tile ownership and readback layout are shared by both targets. */
import { fail } from '../ir/fault'
import { bufferUsage as u, shaderStage, mapRead } from '../device/webgpu/flags'
import { kernel, textureLayout } from './kernel'
import type { PackedScene } from './packing'
import { bundleLimit, tileEdge } from './film'
import type { Device, Batch, Dispatch, Usage } from './types'

type Stats = Pick<Usage, 'uploads' | 'submissions' | 'bytes' | 'dispatches' | 'readbacks'>
export interface Driver {
  bind(scene: PackedScene, stats: Stats, consumer?: 'resident'): Promise<Dispatch>
  computeInputs?(): { geometry: GPUBuffer; scene: GPUBuffer; pipelines: GPUComputePipeline[] }
  fragmentInputs?(): { programs: WebGLProgram[] }
  dispose(): void
}
const capacity = tileEdge * tileEdge * 64
function unsupported(reason: string): never {
  return fail('trace.capability', ['tracing', 'device'], reason)
}
function parameters(b: Batch) {
  return new Uint32Array([
    b.tile.x,
    b.tile.y,
    b.tile.width,
    b.tile.height,
    b.first,
    b.count,
    b.maxBounces,
    b.seed,
  ])
}

function compute(device: GPUDevice): Driver {
  const limits = device.limits
  if (
    limits.maxStorageBuffersPerShaderStage < 3 ||
    limits.maxComputeInvocationsPerWorkgroup < 64 ||
    limits.maxComputeWorkgroupSizeX < 8 ||
    limits.maxComputeWorkgroupSizeY < 8 ||
    limits.maxComputeWorkgroupsPerDimension < tileEdge / 8 ||
    limits.maxStorageBufferBindingSize < capacity
  )
    unsupported('Compute storage or workgroup limits')
  let sceneKey = ''
  const layout = device.createBindGroupLayout({
    entries: (['read-only-storage', 'read-only-storage', 'uniform', 'storage'] as const).map(
      (type, binding) => ({ binding, visibility: shaderStage.compute, buffer: { type } }),
    ),
  })
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] })
  // Only CPU film consumers allocate this storage. A single output buffer is
  // copied before each reuse, into disjoint ranges of one mapped staging buffer.
  const allocate = () => {
    if (limits.maxBufferSize < capacity * bundleLimit) unsupported('WebGPU readback capacity')
    const params = Array.from({ length: bundleLimit }, () =>
      device.createBuffer({ size: 32, usage: u.uniform | u.copyTarget }),
    )
    const output = device.createBuffer({ size: capacity, usage: u.storage | u.copySource })
    const staging = device.createBuffer({
      size: capacity * bundleLimit,
      usage: u.copyTarget | u.mapRead,
    })
    return { params, output, staging, bytes: output.size + staging.size + 32 * params.length }
  }
  let transfer: ReturnType<typeof allocate> | undefined
  function releaseTransfer() {
    transfer?.output.destroy()
    transfer?.staging.destroy()
    transfer?.params.forEach((p) => p.destroy())
    transfer = undefined
  }
  let geometry: GPUBuffer | undefined,
    scene: GPUBuffer | undefined,
    geometryKey = '',
    shaderKey = '',
    lost = false
  let pipelines: GPUComputePipeline[] = []
  device.lost.then(() => {
    lost = true
  })
  const upload = (data: Float32Array) => {
    const buffer = device.createBuffer({
      size: data.byteLength,
      usage: u.storage | u.copyTarget,
      mappedAtCreation: true,
    })
    new Float32Array(buffer.getMappedRange()).set(data)
    buffer.unmap()
    return buffer
  }
  return {
    computeInputs() {
      if (!geometry || !scene || lost) unsupported('Compute scene unavailable')
      return { geometry, scene, pipelines }
    },
    async bind(p, stats, consumer) {
      if (lost) unsupported('WebGPU device lost')
      if (
        [p.geometry.byteLength, p.sceneLength * 4].some(
          (bytes) => bytes > Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize),
        )
      )
        unsupported('Packed scene exceeds WebGPU buffer capacity')
      device.pushErrorScope('validation')
      device.pushErrorScope('out-of-memory')
      let groups: GPUBindGroup[] = []
      try {
        if (shaderKey !== p.shaderKey || !pipelines.length) {
          const compiled = []
          for (const guides of [false, true]) {
            const module = device.createShaderModule({
              label: guides ? 'trace.guides' : 'trace.transport',
              code: kernel('webgpu', p, guides),
            })
            const info = await module.getCompilationInfo()
            const errors = info.messages.filter((m) => m.type === 'error')
            if (errors.length)
              unsupported(
                errors
                  .slice(0, 5)
                  .map((m) => m.lineNum + ' ' + m.message)
                  .join('\n'),
              )
            compiled.push(
              await device.createComputePipelineAsync({
                layout: pipelineLayout,
                compute: { module, entryPoint: 'main' },
              }),
            )
          }
          pipelines = compiled
          shaderKey = p.shaderKey
        }
        if (!geometry || geometryKey !== p.geometryKey) {
          geometry?.destroy()
          geometry = upload(p.geometry)
          geometryKey = p.geometryKey
          stats.uploads++
        }
        if (scene && sceneKey === p.sceneKey)
          device.queue.writeBuffer(
            scene,
            0,
            p.sceneHead.buffer as ArrayBuffer,
            p.sceneHead.byteOffset,
            p.scenePrefix * 4,
          )
        else {
          scene?.destroy()
          scene = upload(p.scene)
          sceneKey = p.sceneKey
        }
        if (consumer !== 'resident') {
          const bound = [geometry, scene]
          const { params, output } = (transfer ??= allocate())
          groups = params.map((uniform) =>
            device.createBindGroup({
              layout,
              entries: [...bound, uniform, output].map((buffer, binding) => ({
                binding,
                resource: { buffer },
              })),
            }),
          )
        }
        stats.bytes = geometry.size + scene.size + (transfer?.bytes ?? 0)
      } finally {
        const memory = await device.popErrorScope(),
          validation = await device.popErrorScope()
        if (memory || validation) {
          geometryKey = ''
          sceneKey = ''
          releaseTransfer()
          unsupported((memory ?? validation)!.message)
        }
      }
      const bundle = async (requests: readonly Batch[]) => {
        if (lost) unsupported('WebGPU device lost')
        if (!transfer || !requests.length || requests.length > groups.length)
          unsupported('Invalid WebGPU dispatch count')
        const { params, output, staging } = transfer
        const commands = device.createCommandEncoder()
        const offsets = [0]
        let bytes = 0
        for (const [i, b] of requests.entries()) {
          const { width, height } = b.tile,
            size = width * height * 64
          if (size <= 0 || size > capacity || b.count > 8) unsupported('Invalid WebGPU tile batch')
          // Queue writes precede the full command buffer. Each pass needs its
          // own uniform, otherwise every pass would see the final sample address.
          device.queue.writeBuffer(params[i], 0, parameters(b))
          const pass = commands.beginComputePass()
          pass.setPipeline(pipelines[Number(b.guides)])
          pass.setBindGroup(0, groups[i])
          pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8))
          pass.end()
          commands.copyBufferToBuffer(output, 0, staging, bytes, size)
          bytes += size
          offsets.push(bytes / 4)
        }
        device.queue.submit([commands.finish()])
        stats.submissions++
        stats.dispatches = (stats.dispatches ?? 0) + requests.length
        await staging.mapAsync(mapRead, 0, bytes)
        stats.readbacks = (stats.readbacks ?? 0) + 1
        try {
          if (lost) unsupported('WebGPU device lost')
          const data = new Float32Array(staging.getMappedRange(0, bytes).slice(0))
          return requests.map((_, i) => data.subarray(offsets[i], offsets[i + 1]))
        } finally {
          staging.unmap()
        }
      }
      return Object.assign(async (b: Batch) => (await bundle([b]))[0], { bundle })
    },
    dispose() {
      scene?.destroy()
      geometry?.destroy()
      releaseTransfer()
      pipelines = []
    },
  }
}

const vertex = `#version 300 es
void main(){
 vec2 xy=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(xy*2.-1.,0.,1.);
}`
function fragment(gl: WebGL2RenderingContext): Driver {
  if (
    !gl.getExtension('EXT_color_buffer_float') ||
    gl.getParameter(gl.MAX_DRAW_BUFFERS) < 4 ||
    gl.getParameter(gl.MAX_COLOR_ATTACHMENTS) < 4 ||
    !gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision
  )
    unsupported('Four float colour targets and highp required')
  let sceneKey = ''
  const limit: number = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  const textures = textureLayout(limit)
  const check = () => {
    const code = gl.getError()
    if (code !== gl.NO_ERROR || gl.isContextLost()) unsupported('WebGL 2 error ' + code)
  }
  function program(source: string) {
    const program = gl.createProgram() ?? unsupported('Program allocation failed')
    try {
      for (const [i, code] of [vertex, source].entries()) {
        const s =
          gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER) ??
          unsupported('Shader allocation failed')
        gl.shaderSource(s, code)
        gl.compileShader(s)
        gl.attachShader(program, s)
        gl.deleteShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
          unsupported(gl.getShaderInfoLog(s) ?? 'GLSL compile failed')
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        unsupported(gl.getProgramInfoLog(program) ?? 'GLSL link failed')
      return program
    } catch (e) {
      gl.deleteProgram(program)
      throw e
    }
  }
  function texture(width: number, height: number) {
    const t = gl.createTexture() ?? unsupported('Texture allocation failed')
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height)
    return t
  }
  function upload(data: Float32Array) {
    const pixels = data.length / 4,
      width = Math.min(textures.columns, pixels),
      height = Math.ceil(pixels / width)
    if (height > limit) unsupported('Packed scene exceeds texture capacity')
    const handle = texture(width, height)
    try {
      const full = Math.floor(pixels / width)
      if (full) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, full, gl.RGBA, gl.FLOAT, data)
      if (pixels % width)
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          full,
          pixels % width,
          1,
          gl.RGBA,
          gl.FLOAT,
          data.subarray(full * width * 4),
        )
      check()
      return { handle, width, bytes: width * height * 16 }
    } catch (e) {
      gl.deleteTexture(handle)
      throw e
    }
  }
  let geometry: ReturnType<typeof upload> | undefined,
    scene: ReturnType<typeof upload> | undefined,
    geometryKey = '',
    shaderKey = ''
  let programs: WebGLProgram[] = []
  const framebuffer = gl.createFramebuffer() ?? unsupported('Framebuffer allocation failed')
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  const targets = [0, 1, 2, 3].map((i) => {
    const t = texture(tileEdge, tileEdge)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)
    return t
  })
  gl.drawBuffers(targets.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
    unsupported('Incomplete RGBA32F framebuffer')
  return {
    fragmentInputs() {
      return { programs }
    },
    async bind(p, stats) {
      if (shaderKey !== p.shaderKey || !programs.length) {
        const next: WebGLProgram[] = []
        try {
          for (const guides of [false, true])
            next.push(program(kernel('webgl2', p, guides, { textures })))
        } catch (e) {
          next.forEach((t) => gl.deleteProgram(t))
          throw e
        }
        programs.forEach((old) => gl.deleteProgram(old))
        programs = next
        shaderKey = p.shaderKey
      }
      if (!geometry || geometryKey !== p.geometryKey) {
        gl.deleteTexture(geometry?.handle ?? null)
        geometry = undefined
        geometry = upload(p.geometry)
        geometryKey = p.geometryKey
        stats.uploads++
      }
      if (scene && sceneKey === p.sceneKey && p.scenePrefix <= 4 * scene.width) {
        gl.bindTexture(gl.TEXTURE_2D, scene.handle)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, p.scenePrefix / 4, 1, gl.RGBA, gl.FLOAT, p.sceneHead)
      } else {
        gl.deleteTexture(scene?.handle ?? null)
        scene = undefined
        scene = upload(p.scene)
        sceneKey = p.sceneKey
      }
      stats.bytes = capacity + geometry.bytes + scene.bytes
      gl.bindVertexArray(null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      for (const flag of [
        gl.BLEND,
        gl.SCISSOR_TEST,
        gl.DEPTH_TEST,
        gl.CULL_FACE,
        gl.DITHER,
        gl.RASTERIZER_DISCARD,
      ])
        gl.disable(flag)
      gl.colorMask(true, true, true, true)
      for (const [i, t] of [geometry, scene].entries()) {
        gl.activeTexture(gl.TEXTURE0 + i)
        gl.bindSampler(i, null)
        gl.bindTexture(gl.TEXTURE_2D, t.handle)
      }
      const channels = new Float32Array(tileEdge * tileEdge * 4)
      return async (b) => {
        const { width, height } = b.tile,
          program = programs[Number(b.guides)]
        gl.viewport(0, 0, width, height)
        gl.useProgram(program)
        const location = (name: string) => gl.getUniformLocation(program, name)
        gl.uniform1i(location('dataTex'), 0)
        gl.uniform1i(location('paramTex'), 1)
        const u = parameters(b)
        gl.uniform4uiv(location('tile'), u.subarray(0, 4))
        gl.uniform4uiv(location('batch'), u.subarray(4))
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        stats.submissions++
        stats.dispatches = (stats.dispatches ?? 0) + 1
        const result = new Float32Array(width * height * 16)
        // Fragment y=0 is the first logical (top) row of a tile. No presentation flip.
        for (let i = 0; i < 4; i++) {
          gl.readBuffer(gl.COLOR_ATTACHMENT0 + i)
          channels[0] = NaN
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, channels)
          stats.readbacks = (stats.readbacks ?? 0) + 1
          if (Number.isNaN(channels[0])) unsupported('Missing WebGL 2 readback for layer ' + i)
          for (let j = 0; j < width * height; j++)
            for (let c = 0; c < 4; c++) result[16 * j + 4 * i + c] = channels[4 * j + c]
        }
        check()
        if (stats.submissions % 8 === 0) await new Promise<void>((done) => setTimeout(done, 0))
        return result
      }
    },
    dispose() {
      programs.forEach((p) => gl.deleteProgram(p))
      gl.deleteFramebuffer(framebuffer)
      for (const t of [...targets, scene?.handle, geometry?.handle]) if (t) gl.deleteTexture(t)
    },
  }
}
export function driver(device: Device) {
  return 'queue' in device ? compute(device) : fragment(device)
}
