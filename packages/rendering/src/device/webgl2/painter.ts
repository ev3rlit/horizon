import type { Rect, Target } from '../types'
import type { GL } from './context'
import { must } from './fault'
import type { Samplers } from './samplers'
import type { State } from './state'
import { gpuTexture, type GpuTexture, type Textures } from './textures'

const vertex = `#version 300 es
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`
const head = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D source;
`
const fragments = {
  // An integer target needs no extension and keeps every bit of a 32-bit depth.
  depth: `${head}
out uvec4 word;
void main() {
  word = uvec4(floatBitsToUint(texelFetch(source, ivec2(gl_FragCoord.xy), 0).r), 0u, 0u, 1u);
}`,
  // Both undo what the hardware does on the way: it decodes sRGB texels that are read and
  // encodes those that are written.
  fromSrgb: `${head}
out vec4 color;
void main() {
  vec4 v = texelFetch(source, ivec2(gl_FragCoord.xy), 0);
  color = vec4(mix(v.rgb * 12.92, 1.055 * pow(v.rgb, vec3(1.0 / 2.4)) - 0.055,
    step(0.0031308, v.rgb)), v.a);
}`,
  toSrgb: `${head}
out vec4 color;
void main() {
  vec4 v = texelFetch(source, ivec2(gl_FragCoord.xy), 0);
  color = vec4(mix(v.rgb / 12.92, pow((v.rgb + 0.055) / 1.055, vec3(2.4)),
    step(0.04045, v.rgb)), v.a);
}`,
}

/** Draws for transfers that WebGL has no command for. */
export class Painter {
  private readonly programs = new Map<string, WebGLProgram>()

  constructor(
    private readonly gl: GL,
    private readonly state: State,
    private readonly textures: Textures,
    private readonly samplers: Samplers,
  ) {}

  /** Takes a region of one mip and layer out of any kind of texture. */
  private extract({ texture, mip, layer }: Target, region: Rect): GpuTexture {
    const { format, label } = texture.description
    const { width, height } = region
    const copy = this.textures.create({
      label: label + ' (copy)',
      format,
      shape: '2d',
      width,
      height,
      depth: 1,
      mips: 1,
      store: false,
      render: true,
    })
    this.textures.copyRegion({ texture, mip, layer }, { texture: copy, mip: 0, layer: 0 }, region)
    return copy
  }

  private paint(kind: keyof typeof fragments, source: GpuTexture, to: Target, size: Rect) {
    const { gl, state } = this
    let program = this.programs.get(kind)
    if (!program) this.programs.set(kind, (program = this.build(kind)))
    state.framebuffer('draw', this.textures.framebuffer([to]))
    state.useProgram(program)
    state.vertexArray(null)
    state.depthTest(null)
    state.culling('none')
    state.blend([undefined])
    state.scissor(null)
    state.viewport(size)
    this.textures.bind(0, source)
    state.sampler(0, this.samplers.raw)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** WebGL cannot read depth back, so this rewrites it as the bits of its numbers. The caller
   * releases the result. */
  depthWords(from: Target, region: Rect): GpuTexture {
    const { textures } = this
    const { width, height } = region
    const copy = this.extract(from, region)
    const words = textures.create({ ...copy.description, format: 'r32uint' })
    this.paint('depth', copy, { texture: words, mip: 0, layer: 0 }, { x: 0, y: 0, width, height })
    textures.release(copy)
    return words
  }

  /** Copies between an sRGB format and its linear twin and keeps the stored bytes. Commands
   * of WebGL either refuse this or convert the colours, and Chrome on Metal even converts
   * bytes that go through a pixel buffer. */
  copyEncoded(from: Target, to: Target, width: number, height: number, layers: number) {
    const size = { x: 0, y: 0, width, height }
    const kind = from.texture.description.format.endsWith('srgb') ? 'fromSrgb' : 'toSrgb'
    for (let i = 0; i < layers; i++) {
      const copy = this.extract({ ...from, layer: from.layer + i }, size)
      this.paint(kind, copy, { ...to, layer: to.layer + i }, size)
      this.textures.release(copy)
    }
    gpuTexture(to.texture).version++
  }

  private build(kind: keyof typeof fragments): WebGLProgram {
    const { gl } = this
    const program = gl.createProgram()
    for (const [type, code] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragments[kind]],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    must(
      gl.getProgramParameter(program, gl.LINK_STATUS) || gl.isContextLost(),
      'program',
      ['device', kind],
      'A program of the device itself did not compile',
      { log: gl.getProgramInfoLog(program) },
    )
    // The only sampler starts at unit 0, where `paint` binds the texture.
    return program
  }

  dispose() {
    for (const program of this.programs.values()) {
      this.state.forgetProgram(program)
      this.gl.deleteProgram(program)
    }
    this.programs.clear()
  }
}
