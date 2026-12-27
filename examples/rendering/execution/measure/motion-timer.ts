import type { WebGL2Device } from '@everlight/rendering/webgl2'

// Terminal diagnostic on the same context, after closing all scenes. No scene,
// timer pool, pass sum, readback or JS wait inside the elapsed interval.
export async function timerControl(device: WebGL2Device, mode: 'flush' | 'tiles' = 'flush') {
  const gl = device.gpu
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  if (!ext) return { unsupported: true }
  const target = ext.TIME_ELAPSED_EXT
  const bits = gl.getQuery(target, ext.QUERY_COUNTER_BITS_EXT)
  const width = 160,
    height = 90,
    draws = mode === 'tiles' ? 64 : 24
  const program = gl.createProgram()!
  const textures: WebGLTexture[] = []
  const outputs: WebGLFramebuffer[] = []
  const groups = new Map<number, { output: WebGLFramebuffer; x: number; y: number }[]>()
  function compile(type: number, code: string) {
    const shader = gl.createShader(type)!
    try {
      gl.shaderSource(shader, '#version 300 es\n' + code)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw Error(String(gl.getShaderInfoLog(shader)))
      gl.attachShader(program, shader)
    } finally {
      gl.deleteShader(shader)
    }
  }
  async function measure(flush: boolean, targets: number) {
    const query = gl.createQuery()!
    try {
      const before = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT))
      const commands = groups.get(targets)!
      const start = performance.now()
      gl.beginQuery(target, query)
      for (const { output, x, y } of commands) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, output)
        if (mode === 'tiles') gl.viewport(x, y, width, height)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        if (flush) gl.flush()
      }
      gl.endQuery(target)
      gl.flush()
      await device.idle()
      const completionMs = performance.now() - start
      while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
        if (performance.now() - start > 2000) throw Error('No elapsed control result')
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
      const disjoint = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT)) || before
      const nanoseconds = gl.getQueryParameter(query, gl.QUERY_RESULT) as number
      const collectionMs = performance.now() - start
      if (!Number.isSafeInteger(nanoseconds) || nanoseconds < 0) throw Error('Malformed control query')
      const pixel = new Uint8Array(4)
      const last = commands.at(-1)!
      gl.readPixels(last.x, last.y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      if (gl.getError() !== gl.NO_ERROR || pixel[3] !== 255 || pixel[1] !== 255)
        throw Error('Invalid control output')
      return {
        flush,
        targets,
        startMs: performance.timeOrigin + start,
        disjoint,
        nanoseconds,
        completionMs,
        collectionMs,
        pixel: [...pixel],
      }
    } finally {
      gl.deleteQuery(query)
    }
  }
  try {
    await device.idle()
    compile(
      gl.VERTEX_SHADER,
      'void main(){gl_Position=vec4(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0,0.,1.);}',
    )
    compile(
      gl.FRAGMENT_SHADER,
      `precision highp float;
      out vec4 value;
      void main(){
        float x=dot(${mode === 'tiles' ? 'mod(gl_FragCoord.xy,vec2(160.,90.))' : 'gl_FragCoord.xy'},vec2(0.7,0.3));
        for(int i=0;i<${mode === 'tiles' ? 256 : 64};i++) x=sin(x+float(i));
        value=vec4(x*.5+.5,1.,.25,1.);
      }`,
    )
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(String(gl.getProgramInfoLog(program)))
    gl.useProgram(program)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    for (const state of [gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE, gl.STENCIL_TEST])
      gl.disable(state)
    gl.colorMask(true, true, true, true)
    gl.viewport(0, 0, width, height)
    const layouts = mode === 'tiles' ? [1, 16, 32, 64] : [draws]
    for (const targets of layouts) {
      // Each layout shades 64 non-overlapping 160x90 tiles. Change only the
      // partition into render targets. The original control changes only flush.
      const tiles = draws / targets,
        columns = 2 ** Math.ceil(Math.log2(tiles) / 2)
      const commands = []
      for (let i = 0; i < targets; i++) {
        const texture = gl.createTexture()!,
          output = gl.createFramebuffer()!
        textures.push(texture)
        outputs.push(output)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width * columns, (height * tiles) / columns)
        gl.bindFramebuffer(gl.FRAMEBUFFER, output)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error('Incomplete control framebuffer')
        for (let j = 0; j < tiles; j++) {
          const x = (j % columns) * width,
            y = Math.floor(j / columns) * height
          commands.push({ output, x, y })
          gl.viewport(x, y, width, height)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
        }
      }
      groups.set(targets, commands)
    }
    await device.idle()
    const rows = []
    if (mode === 'tiles') {
      for (const targets of [...layouts, ...layouts.reverse()]) rows.push(await measure(false, targets))
    } else
      for (const flush of [false, true, true, false, false, true, true, false])
        rows.push(await measure(flush, draws))
    const timestampBits =
      mode === 'tiles' ? gl.getQuery(ext.TIMESTAMP_EXT, ext.QUERY_COUNTER_BITS_EXT) : undefined
    return { bits, timestampBits, mode, width, height, draws, rows }
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(null)
    gl.deleteProgram(program)
    for (const output of outputs) gl.deleteFramebuffer(output)
    for (const texture of textures) gl.deleteTexture(texture)
  }
}
