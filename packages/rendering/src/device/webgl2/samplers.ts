import type { Sampler } from '../../ir/types'
import { samplerKey, samplerState } from '../shared/state'
import type { Extensions, GL } from './context'

/** Sampler objects keep filtering out of the textures. One depth texture can so be compared
 * through one unit and read raw through another in the same draw. */
export class Samplers {
  private readonly all = new Map<string, WebGLSampler>()
  /** For `textureLoad`, which has no sampler. Every format is complete with it. */
  readonly raw: WebGLSampler

  constructor(
    private readonly gl: GL,
    private readonly extensions: Extensions,
  ) {
    this.raw = this.get({ filter: 'nearest' })
  }

  get(sampler: Sampler): WebGLSampler {
    const key = samplerKey(sampler)
    const known = this.all.get(key)
    if (known) return known
    const { gl } = this
    const { filter, mip, address, anisotropy, compare } = samplerState(sampler)
    const handle = gl.createSampler()!
    const set = (name: number, value: number) => gl.samplerParameteri(handle, name, value)
    const linear = filter === 'linear'
    set(gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
    set(
      gl.TEXTURE_MIN_FILTER,
      mip === 'linear'
        ? linear
          ? gl.LINEAR_MIPMAP_LINEAR
          : gl.NEAREST_MIPMAP_LINEAR
        : linear
          ? gl.LINEAR_MIPMAP_NEAREST
          : gl.NEAREST_MIPMAP_NEAREST,
    )
    const wrap = { clamp: gl.CLAMP_TO_EDGE, repeat: gl.REPEAT, mirror: gl.MIRRORED_REPEAT }[address]
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) set(axis, wrap)
    // A device may offer less than asked for, down to none, exactly as WebGPU clamps it.
    const { anisotropic, maxAnisotropy } = this.extensions
    const samples = Math.min(anisotropy, maxAnisotropy)
    if (anisotropic && samples > 1)
      gl.samplerParameterf(handle, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, samples)
    if (compare) {
      const functions = {
        greater: gl.GREATER,
        'greater-equal': gl.GEQUAL,
        less: gl.LESS,
        'less-equal': gl.LEQUAL,
      }
      set(gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
      set(gl.TEXTURE_COMPARE_FUNC, functions[compare])
    }
    this.all.set(key, handle)
    return handle
  }

  dispose() {
    for (const handle of this.all.values()) this.gl.deleteSampler(handle)
    this.all.clear()
  }
}
