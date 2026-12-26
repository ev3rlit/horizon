import type { DeviceTexture, Rect, Target, TextureDescription } from '../types'
import { formatInfo } from '../shared/formats'
import { Handle } from '../shared/handle'
import { mipSize, textureBytes } from '../shared/size'
import type { GL } from './context'
import { must } from './fault'
import { elements, glFormats } from './formats'
import type { State } from './state'

type Copy = { readonly texture: GpuTexture; version: number }

export class GpuTexture extends Handle implements DeviceTexture {
  readonly bytes: number
  /** The mips that sampling sees at the moment. It is texture state in WebGL, and starts
   * with a range that reaches past the last mip, so none is known yet. */
  base = -1
  top = -1
  /** Counts changes of the content, so that a snapshot knows whether it is current. */
  version = 0
  /** Copy that shaders read while the texture itself is the read-only depth target. */
  snapshot: Copy | null = null
  /** Copies of single mips, for draws that read several of them. */
  readonly mips = new Map<number, Copy>()
  readonly framebuffers = new Set<string>()
  constructor(
    owner: object,
    id: number,
    readonly description: TextureDescription,
    readonly target: number,
    readonly gpu: WebGLTexture,
  ) {
    super(owner, id, description.label)
    this.bytes = textureBytes(description)
  }
}

export const gpuTexture = (texture: DeviceTexture) => texture as GpuTexture

/** Owns textures and the framebuffers made of them. */
export class Textures {
  private readonly all = new Set<GpuTexture>()
  private readonly framebuffers = new Map<string, WebGLFramebuffer>()
  private next = 1

  constructor(
    private readonly owner: object,
    private readonly gl: GL,
    private readonly state: State,
  ) {}

  get count() {
    return { textures: this.all.size, framebuffers: this.framebuffers.size }
  }

  create(description: TextureDescription): GpuTexture {
    const { gl } = this
    const { shape, mips, width, height, depth, format, label } = description
    const target =
      shape === '2d'
        ? gl.TEXTURE_2D
        : shape === 'cube'
          ? gl.TEXTURE_CUBE_MAP
          : shape === '3d'
            ? gl.TEXTURE_3D
            : gl.TEXTURE_2D_ARRAY
    const handle = gl.createTexture()
    must(handle, 'allocation', [label], 'WebGL could not create a texture')
    const internal = gl[glFormats[format][0]] as number
    this.state.texture(this.state.scratch, target, handle, true)
    if (shape === '2d' || shape === 'cube') gl.texStorage2D(target, mips, internal, width, height)
    else gl.texStorage3D(target, mips, internal, width, height, depth)
    const texture = new GpuTexture(this.owner, this.next++, description, target, handle)
    this.all.add(texture)
    return texture
  }

  /** Binds a texture for sampling, limited to one mip when `mip` is given. */
  bind(unit: number, texture: GpuTexture, mip?: number) {
    const base = mip ?? 0
    const top = mip ?? texture.description.mips - 1
    const change = texture.base !== base || texture.top !== top
    this.state.texture(unit, texture.target, texture.gpu, change)
    if (!change) return
    const { gl } = this
    if (texture.base !== base) gl.texParameteri(texture.target, gl.TEXTURE_BASE_LEVEL, base)
    if (texture.top !== top) gl.texParameteri(texture.target, gl.TEXTURE_MAX_LEVEL, top)
    texture.base = base
    texture.top = top
  }

  write(to: Target, region: Rect, data: ArrayBufferView) {
    const { gl } = this
    const texture = gpuTexture(to.texture)
    const { shape, format } = texture.description
    const [, layout, type] = glFormats[format]
    const { x, y, width, height } = region
    const kind = [gl[layout] as number, gl[type] as number] as const
    const source = elements(data, type)
    this.state.texture(this.state.scratch, texture.target, texture.gpu, true)
    if (shape === '2d' || shape === 'cube') {
      const face = shape === 'cube' ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + to.layer : gl.TEXTURE_2D
      gl.texSubImage2D(face, to.mip, x, y, width, height, ...kind, source, 0)
    } else gl.texSubImage3D(texture.target, to.mip, x, y, to.layer, width, height, 1, ...kind, source, 0)
    texture.version++
  }

  framebuffer(colors: readonly Target[], depth?: Target): WebGLFramebuffer {
    let key = ''
    for (const { texture, mip, layer } of colors) key += `${gpuTexture(texture).id}:${mip}:${layer},`
    if (depth) key += `/${gpuTexture(depth.texture).id}:${depth.mip}:${depth.layer}`
    const known = this.framebuffers.get(key)
    if (known) return known
    const { gl } = this
    const framebuffer = gl.createFramebuffer()
    must(framebuffer, 'allocation', ['framebuffer'], 'WebGL could not create a framebuffer')
    this.state.framebuffer('draw', framebuffer)
    colors.forEach((color, i) => this.attach(gl.COLOR_ATTACHMENT0 + i, color))
    if (depth) this.attach(gl.DEPTH_ATTACHMENT, depth)
    // Location `i` of the fragment stage is attachment `i`. This is framebuffer state.
    gl.drawBuffers(colors.length ? colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE])
    const status = gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      this.state.framebuffer('draw', null)
      gl.deleteFramebuffer(framebuffer)
      must(false, 'framebuffer', ['framebuffer'], 'WebGL cannot draw to these textures together', {
        status,
        attachments: [...colors, ...(depth ? [depth] : [])].map(({ texture, mip, layer }) => ({
          texture: texture.description.label,
          format: texture.description.format,
          mip,
          layer,
        })),
      })
    }
    this.framebuffers.set(key, framebuffer)
    for (const { texture } of depth ? [...colors, depth] : colors)
      gpuTexture(texture).framebuffers.add(key)
    return framebuffer
  }

  private attach(point: number, { texture, mip, layer }: Target) {
    const { gl } = this
    const { target, gpu, description } = gpuTexture(texture)
    if (description.shape === '2d') gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, point, target, gpu, mip)
    else if (description.shape === 'cube') {
      const face = gl.TEXTURE_CUBE_MAP_POSITIVE_X + layer
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, point, face, gpu, mip)
    } else gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, point, gpu, mip, layer)
  }

  /** Copies layers between textures of one format. */
  copy(from: Target, to: Target, width: number, height: number, layers: number) {
    for (let i = 0; i < layers; i++)
      this.copyRegion(
        { ...from, layer: from.layer + i },
        { ...to, layer: to.layer + i },
        { x: 0, y: 0, width, height },
      )
  }

  /** Copies a region of one mip and layer to the corner of another. */
  copyRegion(from: Target, to: Target, { x, y, width, height }: Rect) {
    const { gl, state } = this
    const texture = gpuTexture(to.texture)
    const { shape, format } = texture.description
    state.scissor(null)
    texture.version++
    if (formatInfo[format].kind === 'depth') {
      const [read, draw] = [this.framebuffer([], from), this.framebuffer([], to)]
      state.framebuffer('read', read)
      state.framebuffer('draw', draw)
      const source = [x, y, x + width, y + height] as const
      return gl.blitFramebuffer(...source, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    }
    state.framebuffer('read', this.framebuffer([from]))
    state.texture(state.scratch, texture.target, texture.gpu, true)
    if (shape === '2d' || shape === 'cube') {
      const face = shape === 'cube' ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + to.layer : gl.TEXTURE_2D
      return gl.copyTexSubImage2D(face, to.mip, 0, 0, x, y, width, height)
    }
    gl.copyTexSubImage3D(texture.target, to.mip, 0, 0, to.layer, x, y, width, height)
  }

  /** Returns a current copy of a texture. WebGL refuses to sample a depth target even when
   * the pass does not write it, which WebGPU allows. Unchanged content is copied once. */
  snapshot(texture: GpuTexture): GpuTexture {
    const { description } = texture
    texture.snapshot ??= {
      texture: this.create({ ...description, label: `${description.label} (snapshot)` }),
      version: -1,
    }
    const all = Array.from({ length: description.mips }, (_, mip) => mip)
    return this.refresh(texture, texture.snapshot, all)
  }

  /** Returns a current copy of one mip. The range of mips that shaders see belongs to the
   * texture and not to the unit, so one draw can see a texture in one way only. */
  mip(texture: GpuTexture, mip: number): GpuTexture {
    const { description, mips } = texture
    let copy = mips.get(mip)
    if (!copy) {
      const [width, height, depth] = mipSize(description, mip)
      const label = `${description.label} (mip ${mip})`
      const size = { width, height, depth, mips: 1 }
      mips.set(mip, (copy = { texture: this.create({ ...description, ...size, label }), version: -1 }))
    }
    return this.refresh(texture, copy, [mip])
  }

  /** Copies mips to the first mips of a copy, unless it holds the present content. */
  private refresh(texture: GpuTexture, copy: Copy, mips: readonly number[]): GpuTexture {
    if (copy.version === texture.version) return copy.texture
    mips.forEach((from, to) => {
      const [width, height, layers] = mipSize(texture.description, from)
      this.copy(
        { texture, mip: from, layer: 0 },
        { texture: copy.texture, mip: to, layer: 0 },
        width,
        height,
        layers,
      )
    })
    copy.version = texture.version
    return copy.texture
  }

  release(texture: GpuTexture) {
    if (!this.all.delete(texture)) return
    texture.alive = false
    if (texture.snapshot) this.release(texture.snapshot.texture)
    for (const copy of texture.mips.values()) this.release(copy.texture)
    for (const key of texture.framebuffers) {
      const framebuffer = this.framebuffers.get(key)
      // The key stays in the sets of the other attachments, where it now finds nothing.
      if (!framebuffer) continue
      this.framebuffers.delete(key)
      this.state.forgetFramebuffer(framebuffer)
      this.gl.deleteFramebuffer(framebuffer)
    }
    this.state.forgetTexture(texture.gpu)
    this.gl.deleteTexture(texture.gpu)
  }

  dispose() {
    for (const texture of [...this.all]) this.release(texture)
  }
}
