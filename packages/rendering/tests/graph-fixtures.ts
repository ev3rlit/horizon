import assert from 'node:assert/strict'
import { EngineFault } from '../src/engine'
import {
  buffer,
  feature,
  pass,
  read,
  render,
  texture,
  wgsl,
  write,
  type Capabilities,
  type Capability,
  type Document,
  type FeaturePart,
  type Format,
} from '../src/index'

const formats: Capabilities['formats'] = {
  r8unorm: { render: true, blend: true, filter: true, store: false },
  rgba8unorm: { render: true, blend: true, filter: true, store: true },
  'rgba8unorm-srgb': { render: true, blend: true, filter: true, store: false },
  rg16float: { render: true, blend: true, filter: true, store: false },
  rgba16float: { render: true, blend: true, filter: true, store: true },
  r32float: { render: true, blend: false, filter: false, store: true },
  r32uint: { render: true, blend: false, filter: false, store: true },
  rgba32uint: { render: true, blend: false, filter: false, store: true },
  depth32float: { render: true, blend: false, filter: false, store: false },
}
/** What a common WebGPU device offers. */
export const webgpu: Capabilities = Object.freeze<Capabilities>({
  backend: 'webgpu',
  supports: ['compute', 'storageWrite', 'indirect', 'reversedDepth'],
  limits: {
    textureSize: 8192,
    textureSize3d: 2048,
    textureLayers: 256,
    sampledTextures: 16,
    samplers: 16,
    storageBuffers: 8,
    storageTextures: 4,
    uniformBytes: 65536,
    storageBytes: 134217728,
    colorAttachments: 8,
    colorBytes: 32,
  },
  formats,
})
/** What WebGL 2 with the usual extensions offers. */
export const webgl: Capabilities = Object.freeze<Capabilities>({
  backend: 'webgl2',
  supports: ['reversedDepth'],
  limits: { ...webgpu.limits, storageBuffers: 0, storageTextures: 0, storageBytes: 0 },
  formats: Object.fromEntries(
    Object.entries(formats).map(([name, support]) => [name, { ...support, store: false }]),
  ),
})
export const withSupport = (base: Capabilities, ...more: Capability[]): Capabilities => ({
  ...base,
  supports: [...base.supports, ...more],
})

export const kernel = wgsl`
  fn kernel(id: vec3u) -> Out {
    return Out();
  }
`
export const image = (
  id: string,
  options: Omit<Parameters<typeof pass.image>[1], 'program'> & { uses?: string[] },
) => {
  const { uses, ...rest } = options
  return pass.image(id, { ...rest, program: { code: kernel, ...(uses && { uses }) } })
}
export const draw = (
  id: string,
  options: Omit<Parameters<typeof pass.raster>[1], 'program'> & { uses?: string[] },
) => {
  const { uses, ...rest } = options
  return pass.raster(id, { ...rest, program: { code: '', ...(uses && { uses }) } })
}
export const color = (
  id: string,
  options: Partial<Parameters<typeof texture>[1]> = {},
  format: Format = 'rgba16float',
) => texture(id, { format, ...options })
export const words = (id: string, options: Partial<Parameters<typeof buffer>[1]> = {}) =>
  buffer(id, { struct: 'Word', fields: { value: 'u32' }, count: 64, ...options })
export const show = (from: string, stage?: string) =>
  pass.present('show', { from, ...(stage && { reads: [read(from, { as: 'from', stage })] }) })

/** A document with one feature made of these parts. */
export const documentOf = (...parts: FeaturePart[]): Document =>
  render.define('test', feature('test.feature', { category: 'test', description: 'Under test' }, parts))

/** Asserts that something fails with a code, and returns the error data. */
export function fault(run: () => unknown, code: string) {
  try {
    run()
  } catch (error) {
    assert(error instanceof EngineFault, String(error))
    assert.equal(error.data.code, `render.${code}`, error.message)
    return error.data
  }
  return assert.fail(`Expected render.${code}`)
}
export { read, write, pass, texture, buffer }

/** A small generator with a seed, so that a failing case can be run again. */
export function random(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (below: number) => Math.floor(next() * below),
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
  }
}
