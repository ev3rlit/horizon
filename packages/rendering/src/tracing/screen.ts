import { fail } from '../ir/fault'
import { bufferUsage as b, textureUsage as t, shaderStage } from '../device/webgpu/flags'
import { verifyGrid } from './native'
import { screenParameters, screenShader, type ScreenLook, type DisplayPass } from './present-shader'

function passes(data: Float32Array) {
  const result: DisplayPass[] = ['develop']
  if (data[2] > 0) for (let i = 0; i < data[18]; i++) result.push('blur')
  result.push('finish')
  return result
}

export function webScreen(device: GPUDevice, canvas: OffscreenCanvas) {
  const { width, height } = canvas
  const context =
    (canvas.getContext('webgpu') as GPUCanvasContext | null) ??
    fail('trace.capability', ['canvas'], 'WebGPU output unavailable')
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format, alphaMode: 'opaque' })
  const targets = Array.from({ length: 3 }, () =>
    device.createTexture({
      size: [width, height],
      format: 'rgba32float',
      usage: t.target | t.sampled,
    }),
  )
  const params = Array.from({ length: 10 }, () =>
    device.createBuffer({ size: 80, usage: b.uniform | b.copyTarget }),
  )
  const compile = (pass: DisplayPass) => {
    const module = device.createShaderModule({ code: screenShader(pass, false) })
    const entries: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: shaderStage.fragment, buffer: { type: 'uniform' } },
      { binding: 1, visibility: shaderStage.fragment, texture: { sampleType: 'unfilterable-float' } },
    ]
    if (pass !== 'blur')
      entries.push({
        binding: 2,
        visibility: shaderStage.fragment,
        ...(pass === 'develop'
          ? { buffer: { type: 'read-only-storage' as const } }
          : { texture: { sampleType: 'unfilterable-float' as const } }),
      })
    const layout = device.createBindGroupLayout({ entries })
    return device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'vertex' },
      fragment: {
        module,
        entryPoint: 'fragment',
        targets: [{ format: pass === 'finish' ? format : 'rgba32float' }],
      },
    })
  }
  const pipeline = { develop: compile('develop'), blur: compile('blur'), finish: compile('finish') }
  return {
    bytes: width * height * 52 + 800,
    encode(encoder: GPUCommandEncoder, display: GPUTexture, light: GPUBuffer, look: ScreenLook) {
      const values = screenParameters(look)
      let input = display
      for (const [i, name] of passes(values).entries()) {
        const target = name === 'finish' ? context.getCurrentTexture() : targets[i ? 1 + (i % 2) : 0]
        verifyGrid([width, height], target.width, target.height, 'display')
        const pipe = pipeline[name]
        values[19] = i ? 2 ** (i - 1) : 0
        device.queue.writeBuffer(params[i], 0, values)
        const entries: GPUBindGroupEntry[] = [
          { binding: 0, resource: { buffer: params[i] } },
          { binding: 1, resource: input.createView() },
        ]
        if (name !== 'blur')
          entries.push({
            binding: 2,
            resource: name === 'develop' ? { buffer: light } : targets[0].createView(),
          })
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            { view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
          ],
        })
        pass.setPipeline(pipe)
        pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }))
        pass.draw(3)
        pass.end()
        input = target
      }
    },
    dispose() {
      targets.forEach((x) => x.destroy())
      params.forEach((x) => x.destroy())
      context.unconfigure()
    },
  }
}

export function glScreen(gl: WebGL2RenderingContext, canvas: OffscreenCanvas) {
  const { width, height } = canvas
  if (gl.canvas !== canvas)
    fail('trace.capability', ['canvas'], 'The dedicated WebGL context must own this canvas')
  const fault = (reason: string): never => fail('trace.capability', ['display'], reason)
  const framebuffer = gl.createFramebuffer() ?? fault('Framebuffer creation failed')
  const textures = Array.from({ length: 3 }, () => {
    const texture = gl.createTexture() ?? fault('Texture allocation failed')
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    return texture
  })
  function compile(pass: DisplayPass) {
    const program = gl.createProgram() ?? fault('Program allocation failed')
    const vertex = `#version 300 es
    void main(){vec2 xy=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(xy*2.-1.,0.,1.);}`
    for (const [i, code] of [vertex, screenShader(pass, true)].entries()) {
      const shader =
        gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER) ?? fault('Shader allocation failed')
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) fault(gl.getShaderInfoLog(shader) ?? pass)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) fault(gl.getProgramInfoLog(program) ?? pass)
    return program
  }
  const programs = { develop: compile('develop'), blur: compile('blur'), finish: compile('finish') }
  return {
    bytes: width * height * 52,
    draw(display: WebGLTexture, light: readonly WebGLTexture[], look: ScreenLook) {
      const values = screenParameters(look)
      verifyGrid([width, height], gl.drawingBufferWidth, gl.drawingBufferHeight, 'display')
      gl.bindVertexArray(null)
      gl.viewport(0, 0, width, height)
      let source = display
      for (const [i, name] of passes(values).entries()) {
        const output = name === 'finish' ? null : textures[i ? 1 + (i % 2) : 0]
        gl.bindFramebuffer(gl.FRAMEBUFFER, output ? framebuffer : null)
        if (output) {
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0)
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            fault('Invalid display target')
        }
        const program = programs[name]
        gl.useProgram(program)
        const texturesIn =
          name === 'develop'
            ? [source, ...light.slice(0, 3)]
            : name === 'finish'
              ? [source, textures[0]]
              : [source]
        for (const [j, tex] of texturesIn.entries()) {
          gl.activeTexture(gl.TEXTURE0 + j)
          gl.bindSampler(j, null)
          gl.bindTexture(gl.TEXTURE_2D, tex)
          gl.uniform1i(gl.getUniformLocation(program, ['image', 'extra', 'lightD', 'lightI'][j]), j)
        }
        values[19] = i ? 2 ** (i - 1) : 0
        for (let j = 0; j < 5; j++)
          gl.uniform4fv(
            gl.getUniformLocation(program, 'settings.' + 'abcde'[j]),
            values.subarray(j * 4, j * 4 + 4),
          )
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        if (output) source = output
      }
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) fault('WebGL display failed')
    },
    dispose() {
      gl.deleteFramebuffer(framebuffer)
      textures.forEach((t) => gl.deleteTexture(t))
      Object.values(programs).forEach((p) => gl.deleteProgram(p))
    },
  }
}
