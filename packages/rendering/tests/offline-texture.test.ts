import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { standardMaterial } from '../src/features/material/define'
import { linkMaterials } from '../src/offline/material'
import { textureSampler } from '../src/offline/texture'
import type { Hit } from '../src/offline/types'
import { render } from '../src/render'
import type { RenderWorld, Surface, TextureData } from '../src/scene/types'

function world(...textures: TextureData[]): RenderWorld {
  return {
    id: 'room',
    revision: 0,
    meshes: [],
    instances: [],
    surfaces: [],
    environment: {},
    lights: [],
    textures,
  }
}
const finish = (textures: Surface['textures']): Surface => ({ id: 'plate', program: 'metal', textures })
const linear = (n: number) => ((n / 255 + 0.055) / 1.055) ** 2.4
const near = (a: number, b: number, tolerance = 1e-10) =>
  assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`)
const stripe: TextureData = {
  id: 'stripe',
  width: 4,
  height: 1,
  encoding: 'data',
  pixels: Uint8Array.from([0, 204, 255, 255].flatMap((v) => [v, v, v, v])),
}

test('zero width preserves texel centres and edge clamping, with linear RGB interpolation and linear alpha', () => {
  const pixels = Uint8Array.of(128, 0, 0, 128, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255, 255, 0)
  const sample = textureSampler(
    world(
      { id: 'albedo', width: 2, height: 2, encoding: 'color', pixels },
      { id: 'orm', width: 2, height: 2, encoding: 'data', pixels },
    ),
    finish({ baseColor: 'albedo', emissive: 'albedo', metallicRoughness: 'orm' }),
  )
  const center = sample([0.25, 0.25], 0)
  assert.deepEqual(center.base, [linear(128), 0, 0, 128 / 255])
  assert.deepEqual(center.params, [128 / 255, 0, 0, 128 / 255])
  assert.deepEqual(sample([-1, -1], 0), center)
  assert.deepEqual(sample([2, 2], 0).emission, [1, 1, 1, 0])
  const between = sample([0.5, 0.5], 0)
  assert.deepEqual(between.base, [(linear(128) + 1) / 4, 0.5, 0.5, (128 + 255) / (4 * 255)])
  assert.deepEqual(between.emission, between.base)
})

test('the larger texel span selects a logarithmic blend, clamped at the coarsest available level', () => {
  const sample = textureSampler(world(stripe), finish({ metallicRoughness: 'stripe' }))
  const read = (widthUV: number) => sample([0, 0], widthUV).params[1]
  assert.equal(read(0), 0)
  assert.equal(read(1 / 4), 0)
  near(read(Math.SQRT2 / 4), 0.2)
  near(read(2 / 4), 0.4)
  near(read(1), 0.7, 0.5 / 255 + 1e-10)
  assert.equal(read(Infinity), read(1))
  assert.equal(read(NaN), read(1))
  assert.deepEqual(sample([0, 0], 0).base, [1, 1, 1, 1])
  assert.deepEqual(sample([0, 0], 0).emission, [1, 1, 1, 1])
})

test('the standard material converts world-space ray width to a UV span for all three maps', () => {
  const mapped = {
    ...finish({ baseColor: stripe.id, emissive: stripe.id, metallicRoughness: stripe.id }),
    emissive: [1, 2, 3] as const,
  }
  const doc = render.define('room', standardMaterial(mapped.program, { emissive: true }))
  const { shade } = linkMaterials(doc, { ...world(stripe), surfaces: [mapped] }, [], false)
  const hit: Hit = {
    surface: mapped,
    instance: 0,
    triangle: 0,
    t: 1,
    uv: [0, 0],
    uvPerM: 2,
    normal: [0, 0, 1],
    geometric: [0, 0, 1],
    position: [0, 0, 0],
    rest: [0, 0, 0],
    edgeM: 0,
  }
  assert.equal(shade(hit, 0).roughness, 0)
  const filtered = shade(hit, 0.25)
  near(filtered.base[0], 0.4)
  near(filtered.alpha, 0.4)
  near(filtered.emission[2], 1.2)
  near(filtered.roughness, 0.4)
  near(filtered.metallic, 0.4)
})

test('area filtering includes the last row and column of a non-power-of-two colour texture', () => {
  const pixels = new Uint8Array(5 * 3 * 4)
  pixels.fill(255, pixels.length - 4)
  const tex: TextureData = { id: 'signal', width: 5, height: 3, encoding: 'color', pixels }
  const sample = textureSampler(world(tex), finish({ emissive: tex.id }))
  assert.deepEqual(sample([1, 1], 0).emission, [1, 1, 1, 1])
  const blurred = sample([0, 0], 1).emission
  // One illuminated texel contributes 1/15 of the energy. The raster chain stores sRGB8.
  near(blurred[0], 1 / 15, 0.002)
  near(blurred[3], 1 / 15)
  assert.deepEqual(sample([1, 1], 1).emission, blurred)
})

test('two surfaces share one lazy mip pyramid but identically named textures in other frames stay separate', () => {
  let reads = 0
  const tex = Object.freeze({
    ...stripe,
    get pixels() {
      reads++
      return stripe.pixels
    },
  })
  const scene = world(tex)
  const a = textureSampler(scene, finish({ baseColor: tex.id }))
  const b = textureSampler(scene, finish({ emissive: tex.id }))
  const before = reads
  const blurred = a([0, 0], 1).base
  assert.ok(reads > before)
  const after = reads
  assert.deepEqual(b([0, 0], 1).emission, blurred)
  assert.equal(reads, after)
  const other = textureSampler(
    world({ ...stripe, pixels: new Uint8Array(16) }),
    finish({ baseColor: tex.id }),
  )
  assert.deepEqual(other([0, 0], 1).base, [0, 0, 0, 0])
})

test('unresolved, truncated and unsupported maps are rejected instead of producing a white sample', () => {
  const source = finish({ baseColor: stripe.id })
  const missing = (error: unknown) => {
    if (!(error instanceof EngineFault)) return false
    assert.deepEqual(error.path, ['surfaces', 'plate', 'textures', 'baseColor'])
    return error.data.code === 'render.asset.missing'
  }
  assert.throws(() => textureSampler(world(), source), missing)
  assert.throws(() => textureSampler(world({ ...stripe, width: 5 }), source), missing)
  assert.throws(
    () => textureSampler(world(stripe), finish({ normal: stripe.id })),
    (error: unknown) => error instanceof EngineFault && error.data.code === 'render.op.unsupported',
  )
})
