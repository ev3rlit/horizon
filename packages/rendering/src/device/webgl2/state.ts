import type { Blend, RasterPass } from '../../ir/types'
import type { Rect } from '../types'
import { blendStates } from '../shared/state'
import type { Extensions, GL } from './context'

type Compare = NonNullable<NonNullable<RasterPass['depth']>['compare']>
export type DepthState = Readonly<{
  compare: Compare
  write: boolean
  bias?: Readonly<{ constant: number; slope: number }>
}>
export type Cull = 'back' | 'front' | 'none'

const compares = {
  greater: 'GREATER',
  'greater-equal': 'GEQUAL',
  less: 'LESS',
  'less-equal': 'LEQUAL',
  equal: 'EQUAL',
  always: 'ALWAYS',
} as const satisfies Record<Compare, keyof GL>

const equations = { add: 'FUNC_ADD', min: 'MIN', max: 'MAX' } as const
const factors = {
  zero: 'ZERO',
  one: 'ONE',
  'src-alpha': 'SRC_ALPHA',
  'one-minus-src-alpha': 'ONE_MINUS_SRC_ALPHA',
} as const

/** Equations, then source and destination factors, for colour and for alpha. */
function blendArguments(gl: GL, mode: Blend) {
  const { color, alpha } = blendStates[mode]
  const factor = (name: keyof typeof factors | 'dst', dst: 'DST_COLOR' | 'DST_ALPHA') =>
    gl[name === 'dst' ? dst : factors[name]]
  return {
    equations: [gl[equations[color.operation]], gl[equations[alpha.operation]]] as const,
    factors: [
      factor(color.srcFactor, 'DST_COLOR'),
      factor(color.dstFactor, 'DST_COLOR'),
      factor(alpha.srcFactor, 'DST_ALPHA'),
      factor(alpha.dstFactor, 'DST_ALPHA'),
    ] as const,
  }
}

const slots = (gl: GL, target: number) =>
  target === gl.TEXTURE_2D ? 0 : target === gl.TEXTURE_2D_ARRAY ? 1 : target === gl.TEXTURE_3D ? 2 : 3

/** Every change of context state goes through here, so that nothing is set twice and no
 * pass inherits what another one left behind. Buffer targets other than the uniform ones
 * and the pixel buffers are not cached; whoever binds them unbinds them. */
export class State {
  /** Reserved for uploads, so creating a texture never disturbs the bindings of a draw. */
  readonly scratch: number
  private program: WebGLProgram | null = null
  private vao: WebGLVertexArrayObject | null = null
  private draw: WebGLFramebuffer | null = null
  private read: WebGLFramebuffer | null = null
  private unit = 0
  private textures: (WebGLTexture | null)[]
  private samplers: (WebGLSampler | null)[]
  private uniforms: { buffer: WebGLBuffer | null; offset: number; size: number }[]
  private blending = ''
  private depth = ''
  private mask = true
  private cull: Cull = 'none'
  private view = ''
  private clip = ''

  constructor(
    private readonly gl: GL,
    private readonly extensions: Extensions,
  ) {
    const units = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number
    this.scratch = units - 1
    this.textures = Array(units * 4).fill(null)
    this.samplers = Array(units).fill(null)
    this.uniforms = Array.from({ length: 2 }, () => ({ buffer: null, offset: 0, size: 0 }))
    // The canvas may have served an earlier device, so the baseline is set, not assumed.
    for (let unit = 0; unit < units; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      for (const target of [gl.TEXTURE_2D, gl.TEXTURE_2D_ARRAY, gl.TEXTURE_3D, gl.TEXTURE_CUBE_MAP])
        gl.bindTexture(target, null)
      gl.bindSampler(unit, null)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.useProgram(null)
    gl.bindVertexArray(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    for (const feature of [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE, gl.SCISSOR_TEST, gl.STENCIL_TEST])
      gl.disable(feature)
    // Dithering is on by default and would make the two backends differ.
    gl.disable(gl.DITHER)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.disable(gl.SAMPLE_COVERAGE)
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    gl.disable(gl.RASTERIZER_DISCARD)
    gl.colorMask(true, true, true, true)
    gl.depthMask(true)
    gl.depthRange(0, 1)
    // Vertex stages flip y so that row 0 is the top, and that turns every triangle around.
    gl.frontFace(gl.CW)
    for (const name of [gl.PACK_ALIGNMENT, gl.UNPACK_ALIGNMENT]) gl.pixelStorei(name, 1)
    for (const name of [
      gl.PACK_ROW_LENGTH,
      gl.PACK_SKIP_ROWS,
      gl.PACK_SKIP_PIXELS,
      gl.UNPACK_ROW_LENGTH,
      gl.UNPACK_IMAGE_HEIGHT,
      gl.UNPACK_SKIP_ROWS,
      gl.UNPACK_SKIP_PIXELS,
      gl.UNPACK_SKIP_IMAGES,
    ])
      gl.pixelStorei(name, 0)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    const { clip } = extensions
    clip?.clipControlEXT(clip.LOWER_LEFT_EXT, clip.ZERO_TO_ONE_EXT)
    // Flat values come from the first vertex in WebGPU and by default from the last in GL.
    const { provoking } = extensions
    provoking?.provokingVertexWEBGL(provoking.FIRST_VERTEX_CONVENTION_WEBGL)
  }

  useProgram(program: WebGLProgram) {
    if (this.program === program) return
    this.gl.useProgram((this.program = program))
  }
  vertexArray(vao: WebGLVertexArrayObject | null) {
    if (this.vao === vao) return
    this.gl.bindVertexArray((this.vao = vao))
  }
  framebuffer(kind: 'draw' | 'read', framebuffer: WebGLFramebuffer | null) {
    if (this[kind] === framebuffer) return
    const { gl } = this
    gl.bindFramebuffer(kind === 'draw' ? gl.DRAW_FRAMEBUFFER : gl.READ_FRAMEBUFFER, framebuffer)
    this[kind] = framebuffer
  }
  /** Binds a texture and leaves its unit active, ready for `texParameteri`. */
  texture(unit: number, target: number, texture: WebGLTexture | null, activate = false) {
    const slot = unit * 4 + slots(this.gl, target)
    const same = this.textures[slot] === texture
    if ((!same || activate) && this.unit !== unit) this.gl.activeTexture(this.gl.TEXTURE0 + unit)
    if (!same || activate) this.unit = unit
    if (!same) this.gl.bindTexture(target, (this.textures[slot] = texture))
  }
  sampler(unit: number, sampler: WebGLSampler) {
    if (this.samplers[unit] === sampler) return
    this.gl.bindSampler(unit, (this.samplers[unit] = sampler))
  }
  uniform(point: number, buffer: WebGLBuffer, offset: number, size: number) {
    const bound = this.uniforms[point]!
    if (bound.buffer === buffer && bound.offset === offset && bound.size === size) return
    this.gl.bindBufferRange(this.gl.UNIFORM_BUFFER, point, buffer, offset, size)
    Object.assign(bound, { buffer, offset, size })
  }

  /** One mode per colour attachment. Different modes need `OES_draw_buffers_indexed`. */
  blend(modes: readonly (Blend | undefined)[]) {
    const key = modes.join()
    if (this.blending === key) return
    this.blending = key
    const { gl } = this
    const ext = this.extensions.indexedBlend
    if (modes.every((mode) => mode === modes[0])) {
      const mode = modes[0]
      if (!mode) return gl.disable(gl.BLEND)
      const { equations, factors } = blendArguments(gl, mode)
      gl.enable(gl.BLEND)
      gl.blendEquationSeparate(...equations)
      return gl.blendFuncSeparate(...factors)
    }
    modes.forEach((mode, index) => {
      if (!mode) return ext!.disableiOES(gl.BLEND, index)
      const { equations, factors } = blendArguments(gl, mode)
      ext!.enableiOES(gl.BLEND, index)
      ext!.blendEquationSeparateiOES(index, ...equations)
      ext!.blendFuncSeparateiOES(index, ...factors)
    })
  }
  depthMask(write: boolean) {
    if (this.mask !== write) this.gl.depthMask((this.mask = write))
  }
  depthTest(state: DepthState | null) {
    this.depthMask(Boolean(state?.write))
    const { gl } = this
    const bias = state?.bias && (state.bias.constant || state.bias.slope) ? state.bias : null
    const key = state ? `${state.compare},${bias?.constant},${bias?.slope}` : ''
    if (this.depth === key) return
    this.depth = key
    if (!state) {
      gl.disable(gl.DEPTH_TEST)
      return gl.disable(gl.POLYGON_OFFSET_FILL)
    }
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl[compares[state.compare]])
    if (!bias) return gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(bias.slope, bias.constant)
  }
  culling(cull: Cull) {
    if (this.cull === cull) return
    const { gl } = this
    if (cull === 'none') gl.disable(gl.CULL_FACE)
    else {
      gl.enable(gl.CULL_FACE)
      gl.cullFace(cull === 'back' ? gl.BACK : gl.FRONT)
    }
    this.cull = cull
  }
  /** Row 0 is the top in memory, so top-left rectangles need no conversion. */
  viewport({ x, y, width, height }: Rect) {
    const key = `${x},${y},${width},${height}`
    if (this.view === key) return
    this.view = key
    this.gl.viewport(x, y, width, height)
  }
  scissor(rect: Rect | null) {
    const { gl } = this
    const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : ''
    if (this.clip === key) return
    if (!rect) gl.disable(gl.SCISSOR_TEST)
    else {
      if (!this.clip) gl.enable(gl.SCISSOR_TEST)
      gl.scissor(rect.x, rect.y, rect.width, rect.height)
    }
    this.clip = key
  }

  /** WebGL unbinds what it deletes and may give the same object identity no second life,
   * but a cache that still names a deleted object would skip the next real binding. */
  forgetTexture(texture: WebGLTexture) {
    this.textures = this.textures.map((bound) => (bound === texture ? null : bound))
  }
  forgetFramebuffer(framebuffer: WebGLFramebuffer) {
    if (this.draw === framebuffer) this.draw = null
    if (this.read === framebuffer) this.read = null
  }
  forgetVertexArray(vao: WebGLVertexArrayObject) {
    if (this.vao === vao) this.vao = null
  }
  forgetProgram(program: WebGLProgram) {
    if (this.program !== program) return
    this.program = null
    this.gl.useProgram(null)
  }
}
