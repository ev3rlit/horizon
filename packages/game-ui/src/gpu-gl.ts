import { stride, type Pixels, type DeviceCanvas, type SurfaceOptions } from './gpu-packet.js'
import { depthAllowance } from './spatial.js'

const vertex = `#version 300 es
layout(location=0) in vec4 clip;
layout(location=1) in vec4 tint;
layout(location=2) in vec4 uvxy;
layout(location=3) in vec4 bounds;
out vec4 projected;
out vec4 color;
out vec4 local;
out vec4 region;
void main(){
 projected=clip;
 gl_Position=vec4(clip.xy,clip.z*2.-clip.w,clip.w);
 color=tint; local=uvxy; region=bounds;
}`
const fragment = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec4 projected;
in vec4 color;
in vec4 local;
in vec4 region;
uniform sampler2D paint;
uniform sampler2D depthField;
out vec4 outputColor;
void main(){
 if(any(lessThan(local.zw,region.xy))||any(greaterThanEqual(local.zw,region.zw))) discard;
 vec3 ndc=projected.xyz/projected.w;
 vec2 p=ndc.xy*vec2(.5,-.5)+.5;
 ivec2 extent=textureSize(depthField,0);
 float scene=texelFetch(depthField,ivec2(p*vec2(extent)),0).r;
 if(!(scene>=0.0&&scene<=1.0&&ndc.z+${depthAllowance}>=scene)) discard;
 vec4 c=color*texture(paint,local.xy);
 outputColor=vec4(c.rgb*c.a,c.a);
}`

export function glSurface(canvas: HTMLCanvasElement, options: SurfaceOptions): DeviceCanvas {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
  })
  if (!gl) throw Error('ui.unsupported.webgl2')
  const trace = gl.getExtension('WEBGL_debug_renderer_info')
  const adapter = String(gl.getParameter(trace ? trace.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as {
    TIME_ELAPSED_EXT: number
    GPU_DISJOINT_EXT: number
  } | null
  const shader = (kind: number, code: string) => {
    const s = gl.createShader(kind)!
    gl.shaderSource(s, code)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const reason = gl.getShaderInfoLog(s)
      gl.deleteShader(s)
      throw Error('ui.gpu.shader ' + reason)
    }
    return s
  }
  const program = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const s = shader(type, source)
    gl.attachShader(program, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error('ui.gpu.link ' + gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const vertices = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
  for (let i = 0; i < 4; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride * 4, i * 16)
  }
  gl.uniform1i(gl.getUniformLocation(program, 'paint'), 0)
  gl.uniform1i(gl.getUniformLocation(program, 'depthField'), 1)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const create = (filter: number) => {
    const handle = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, handle)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, key, filter)
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    return handle
  }
  const textures = new Map<Pixels, WebGLTexture>()
  gl.activeTexture(gl.TEXTURE1)
  const field = create(gl.NEAREST)
  let closed = false
  const lost = (event: Event) => {
    event.preventDefault()
    if (!closed) options.onLoss?.('webglcontextlost')
  }
  canvas.addEventListener('webglcontextlost', lost)
  return {
    adapter,
    async submit({ commands, vertices: data, width, height, depth }) {
      if (gl.isContextLost() || closed) throw Error('ui.gpu.lost')
      const start = performance.now()
      let uploadBytes = data.byteLength + depth.byteLength
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.activeTexture(gl.TEXTURE1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, width, height, 0, gl.RED, gl.FLOAT, depth)
      gl.activeTexture(gl.TEXTURE0)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW)
      const query = timer && gl.createQuery()
      if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      for (const { image, start, count } of commands) {
        const t = textures.get(image)
        if (!t) {
          const handle = create(gl.LINEAR)
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            image.width,
            image.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            image.data,
          )
          if (textures.size >= 256) {
            const oldest = textures.keys().next().value!
            gl.deleteTexture(textures.get(oldest)!)
            textures.delete(oldest)
          }
          textures.set(image, handle)
          uploadBytes += image.data.byteLength
        } else gl.bindTexture(gl.TEXTURE_2D, t)
        gl.drawArrays(gl.TRIANGLES, start, count)
      }
      if (query) gl.endQuery(timer!.TIME_ELAPSED_EXT)
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      gl.flush()
      const cpuSubmitMs = performance.now() - start
      try {
        if (!sync || gl.getError() !== gl.NO_ERROR) throw Error('ui.gpu.submit')
        while (true) {
          const state = gl.clientWaitSync(sync, 0, 0)
          if (state === gl.WAIT_FAILED || performance.now() - start > 3000 || gl.isContextLost())
            throw Error('ui.gpu.completion')
          if (state !== gl.TIMEOUT_EXPIRED) break
          await new Promise((resolve) => setTimeout(resolve, 1))
        }
        let deviceMs: number | null = null,
          deviceStatus = 'unavailable'
        if (query) {
          for (let i = 0; i < 25 && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE); i++)
            await new Promise((resolve) => setTimeout(resolve, 1))
          if (gl.getParameter(timer!.GPU_DISJOINT_EXT)) deviceStatus = 'disjoint'
          else if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
            const ns = gl.getQueryParameter(query, gl.QUERY_RESULT) as number
            if (Number.isSafeInteger(ns) && ns > 0 && ns <= 1e6 * (performance.now() - start + 1)) {
              deviceMs = ns / 1e6
              deviceStatus = 'measured'
            } else deviceStatus = 'invalid:' + ns
          } else deviceStatus = 'timeout'
        }
        if (gl.isContextLost()) throw Error('ui.gpu.lost')
        return { deviceMs, deviceStatus, cpuSubmitMs, uploadBytes, draws: commands.length }
      } finally {
        gl.deleteSync(sync)
        gl.deleteQuery(query)
      }
    },
    close() {
      if (closed) return
      closed = true
      canvas.removeEventListener('webglcontextlost', lost)
      for (const texture of textures.values()) gl.deleteTexture(texture)
      textures.clear()
      gl.deleteTexture(field)
      gl.deleteBuffer(vertices)
      gl.useProgram(null)
      gl.deleteProgram(program)
    },
  }
}
