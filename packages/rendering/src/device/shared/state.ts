import type { Blend, Sampler } from '../../ir/types'

type Factor = 'zero' | 'one' | 'src-alpha' | 'one-minus-src-alpha' | 'dst'
type Component = Readonly<{ operation: 'add' | 'min' | 'max'; srcFactor: Factor; dstFactor: Factor }>

const both = (operation: Component['operation'], srcFactor: Factor, dstFactor: Factor) => {
  const component = { operation, srcFactor, dstFactor }
  return { color: component, alpha: component }
}
/** The arithmetic behind every blend name. `dst` means the alpha itself in the alpha part. */
export const blendStates: Readonly<Record<Blend, Readonly<{ color: Component; alpha: Component }>>> = {
  add: both('add', 'one', 'one'),
  over: {
    color: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    alpha: { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  },
  premultiplied: both('add', 'one', 'one-minus-src-alpha'),
  multiply: both('add', 'dst', 'zero'),
  min: both('min', 'one', 'one'),
  max: both('max', 'one', 'one'),
}

export type SamplerState = Required<Omit<Sampler, 'compare'>> & Pick<Sampler, 'compare'>

/** Fills in what a sampler leaves out: linear filtering, mips filtered like texels, and
 * clamped edges. */
export function samplerState(sampler: Sampler): SamplerState {
  const filter = sampler.filter ?? 'linear'
  return {
    filter,
    mip: sampler.mip ?? filter,
    address: sampler.address ?? 'clamp',
    anisotropy: sampler.anisotropy ?? 1,
    ...(sampler.compare && { compare: sampler.compare }),
  }
}

/** How a shader may use a sampler. A texture without filtering needs a `point` one. */
export function samplerClass(sampler: Sampler): 'compare' | 'filter' | 'point' {
  const { compare, filter, mip } = samplerState(sampler)
  return compare ? 'compare' : filter === 'linear' || mip === 'linear' ? 'filter' : 'point'
}

/** Distinguishes samplers that differ in any effective setting. */
export const samplerKey = (sampler: Sampler): string => {
  const { filter, mip, address, anisotropy, compare } = samplerState(sampler)
  return `${filter} ${mip} ${address} ${anisotropy} ${compare ?? ''}`
}
