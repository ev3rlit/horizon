import { fail } from '../../ir/fault'
import { spatialProgramGL, uniforms } from './gpu'
import {
  frameState,
  leases,
  parameters,
  type ReconstructionInput,
  type FrameState,
} from './resident-state'
import { fragments, vertex } from './resident-glsl'

export type ResidentGLInput = ReconstructionInput & {
  guides: readonly WebGLTexture[]
  light: readonly WebGLTexture[]
  history?: ResidentGLHistory
}
export type ResidentGLHistory = Readonly<
  FrameState & {
    identity: WebGLTexture
    signal: readonly WebGLTexture[]
    layers: readonly WebGLTexture[]
    dispose: () => void
  }
>

const fault = (message: string): never =>
  fail('trace.capability', ['output', 'denoise', 'webgl2'], message)

function compile(gl: WebGL2RenderingContext, name: keyof typeof fragments) {
  const { code, inputs } = fragments[name]
  const program = gl.createProgram() ?? fault('Could not create ' + name + ' program')
  const shaders: WebGLShader[] = []
  try {
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, code],
    ] as const) {
      const shader = gl.createShader(kind) ?? fault('Could not create ' + name + ' shader')
      shaders.push(shader)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      fault(
        name +
          ' link: ' +
          [gl.getProgramInfoLog(program), ...shaders.map((s) => gl.getShaderInfoLog(s))].join(' '),
      )
    gl.useProgram(program)
    inputs.forEach((id, unit) => gl.uniform1i(gl.getUniformLocation(program, id), unit))
    const rows = gl.getUniformLocation(program, 'rows[0]')
    return { program, rows }
  } catch (error) {
    gl.deleteProgram(program)
    throw error
  } finally {
    for (const shader of shaders) gl.deleteShader(shader)
  }
}
function compileStages(gl: WebGL2RenderingContext) {
  if (
    !gl.getExtension('EXT_color_buffer_float') ||
    gl.getParameter(gl.MAX_DRAW_BUFFERS) < 4 ||
    gl.getParameter(gl.MAX_COLOR_ATTACHMENTS) < 4 ||
    gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < fragments.temporal.inputs.length
  )
    fault('Reconstruction needs four RGBA32F targets and twelve texture units')
  const programs: WebGLProgram[] = []
  const stage = (name: keyof typeof fragments) => {
    const result = compile(gl, name)
    programs.push(result.program)
    return result
  }
  try {
    const stages = { temporal: stage('temporal'), unpack: stage('unpack'), resolve: stage('resolve') }
    gl.canvas.addEventListener('webglcontextlost', () => cache.delete(gl), { once: true })
    return { ...stages, limit: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number }
  } catch (error) {
    for (const item of programs) gl.deleteProgram(item)
    throw error
  }
}
const cache = new WeakMap<WebGL2RenderingContext, ReturnType<typeof compileStages>>()

function pool(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  stages: ReturnType<typeof compileStages>,
) {
  let bytes = 0
  const textures: WebGLTexture[] = []
  const frames = new Map<WebGLTexture, WebGLFramebuffer>()
  const blocks: WebGLBuffer[] = []
  function texture(mask = false) {
    const t = gl.createTexture() ?? fault('Could not allocate reconstruction texture')
    textures.push(t)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texStorage2D(gl.TEXTURE_2D, 1, mask ? gl.R8 : gl.RGBA32F, width, height)
    bytes += width * height * (mask ? 1 : 16)
    return t
  }
  function destroy() {
    for (const fb of frames.values()) gl.deleteFramebuffer(fb)
    for (const t of textures) gl.deleteTexture(t)
    for (const block of blocks) gl.deleteBuffer(block)
    frames.clear()
    textures.length = blocks.length = 0
  }
  // An immutable attachment set is inspected once. Distinct products never
  // alias, including when a new frame reuses the previous view's scratch.
  function draw(inputs: WebGLTexture[], outputs: WebGLTexture[]) {
    if (inputs.some((t) => outputs.includes(t)) || new Set(outputs).size !== outputs.length)
      fault('Reconstruction feedback loop')
    let fb = frames.get(outputs[0])
    if (!fb) {
      fb = gl.createFramebuffer() ?? fault('Could not allocate a reconstruction framebuffer')
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      outputs.forEach((t, i) =>
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0),
      )
      gl.drawBuffers(outputs.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(fb)
        fault('Incomplete reconstruction framebuffer')
      }
      frames.set(outputs[0], fb)
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    inputs.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindSampler(i, null)
      gl.bindTexture(gl.TEXTURE_2D, t)
    })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  const slots = leases(
    () => ({
      normal: texture(),
      identity: texture(),
      signal: [texture(), texture(), texture()],
      layers: [texture(), texture()],
      display: texture(),
    }),
    destroy,
  )
  try {
    const stats = texture(),
      first = [texture(), texture()],
      second: WebGLTexture[] = []
    let mask: WebGLTexture | undefined
    return {
      gl,
      width,
      height,
      stages,
      slots,
      stats,
      first,
      second,
      draw,
      destroy,
      get bytes() {
        return bytes
      },
      veto(data: Uint8Array) {
        mask ??= texture(true)
        gl.bindTexture(gl.TEXTURE_2D, mask)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
        try {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED, gl.UNSIGNED_BYTE, data)
        } finally {
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
        }
        return mask
      },
      setup(info: Awaited<ReturnType<typeof spatialProgramGL>>, level: number) {
        if (!second.length) second.push(texture(), texture())
        if (!blocks[level]) {
          const block = gl.createBuffer() ?? fault('Could not allocate spatial uniforms')
          blocks[level] = block
          const data = uniforms(info.program, level)
          bytes += data.byteLength
          gl.bindBuffer(gl.UNIFORM_BUFFER, block)
          gl.bufferData(gl.UNIFORM_BUFFER, data, gl.STATIC_DRAW)
        }
        gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, blocks[level])
      },
    }
  } catch (error) {
    destroy()
    throw error
  }
}
type Pool = ReturnType<typeof pool>
const handles = new WeakMap<
  ResidentGLHistory,
  { owner: Pool; slot: ReturnType<Pool['slots']>['slot'] }
>()

/** The off-screen context and all attachments use logical sensor y=0 at
 * texel y=0. Presentation is the sole owner of any canvas origin change. */
export async function encodeDenoiseGL(gl: WebGL2RenderingContext, input: ResidentGLInput) {
  const state = frameState(input)
  const { width, height, iterations } = state
  const { guides: g, light: l } = input
  if (
    g.length !== 4 ||
    l.length !== 4 ||
    new Set([...g, ...l]).size !== 8 ||
    [...g, ...l].some((t) => !t)
  )
    fail('trace.guide', ['output', 'guides'], 'Expected two independent sets of four RGBA32F inputs')
  if (gl.isContextLost()) fault('Context lost before reconstruction')
  const stages = cache.get(gl) ?? compileStages(gl)
  cache.set(gl, stages)
  if (Math.max(width, height) > stages.limit) fault('Active grid exceeds WebGL texture size')
  const filter = iterations ? await spatialProgramGL(gl) : undefined
  const existing = input.history && handles.get(input.history)
  const prev =
    existing &&
    existing.owner.gl === gl &&
    existing.owner.stages === stages &&
    existing.owner.width === width &&
    existing.owner.height === height
      ? existing
      : undefined
  const config = parameters(input, state, prev && input.history)
  const owner = prev?.owner ?? pool(gl, width, height, stages)
  let lease: ReturnType<Pool['slots']> | undefined
  try {
    lease = owner.slots()
    const { slot } = lease
    const { signal, layers, identity, display, normal } = slot
    const old = prev?.slot
    const { stats, draw } = owner
    if (
      [...g, ...l].some((t) =>
        [
          ...signal,
          ...layers,
          identity,
          display,
          normal,
          stats,
          ...owner.first,
          ...owner.second,
        ].includes(t),
      )
    )
      fault('Raw transport aliases a reconstruction attachment')
    const run = (pass: keyof typeof fragments, inputs: WebGLTexture[], outputs: WebGLTexture[]) => {
      const { program, rows } = stages[pass]
      gl.useProgram(program)
      if (rows) gl.uniform4fv(rows, config)
      draw(inputs, outputs)
    }
    gl.bindVertexArray(null)
    gl.viewport(0, 0, width, height)
    gl.colorMask(true, true, true, true)
    for (const flag of [
      gl.BLEND,
      gl.DEPTH_TEST,
      gl.SCISSOR_TEST,
      gl.CULL_FACE,
      gl.DITHER,
      gl.RASTERIZER_DISCARD,
    ])
      gl.disable(flag)
    const veto = input.reactive ? owner.veto(input.reactive) : g[0]
    run(
      'temporal',
      [
        g[0],
        g[2],
        g[3],
        l[0],
        l[1],
        l[2],
        old?.normal ?? g[0],
        old?.identity ?? g[2],
        ...(old?.signal ?? l.slice(0, 3)),
        veto,
      ],
      [identity, signal[1], signal[2], stats],
    )
    let source = owner.first,
      destination = owner.second
    const current = config[7] ? l : signal
    run('unpack', [g[0], l[0], current[1], current[2], stats], [normal, signal[0], ...source])
    if (filter) {
      gl.useProgram(filter.p)
      for (let level = 0; level < iterations; level++) {
        owner.setup(filter, level)
        draw([...source, normal, g[1], identity], destination)
        ;[source, destination] = [destination, source]
      }
    }
    run('resolve', [normal, signal[0], ...source, ...(old?.layers ?? source)], [display, ...layers])
    if (gl.isContextLost()) fault('Context lost during reconstruction')
    const release = lease.dispose
    const dispose = () => {
      handles.delete(history)
      release()
    }
    const history: ResidentGLHistory = Object.freeze({
      ...state,
      identity,
      signal: Object.freeze(signal),
      layers: Object.freeze(layers),
      dispose,
    })
    handles.set(history, { owner, slot })
    return { history, display, bytes: owner.bytes, dispose }
  } catch (error) {
    lease?.dispose()
    if (!lease && !prev) owner.destroy()
    throw error
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.activeTexture(gl.TEXTURE0)
  }
}
