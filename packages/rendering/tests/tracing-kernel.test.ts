import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { fields, declareField } from '../src/features/field'
import { surface, color, layer } from '../src/features/material/surface'
import { field } from '../src/features/material/field'
import { physicalMaterial, freezeFrame } from '../src/offline'
import { render } from '../src/render'
import { kernel, textureLayout } from '../src/tracing/kernel'
import { createPacker } from '../src/tracing/packing'

function fixture(time: number, tint: number, partial = false) {
  const spec = { range: [0, 1], unit: '1', slot: true } as const
  const source = declareField('signal.phase', fields.fract(fields.time()), spec)
  const power = declareField(
    'signal.power',
    fields.multiply(fields.slot('signal.phase'), fields.input('lamp.power')),
    spec,
  )
  const coat = physicalMaterial(
    'signal.lit',
    surface.of({
      color: [tint, 0.3, 0.4],
      alpha: field.coordinate('x'),
      emissive: color.scale([0.1, 0.2, 0.3], field.slot('signal.power')),
    }),
    { doubleSided: true },
  )
  const document = render.parse(render.serialize(render.define('scene.program', coat, power, source)))
  return createPacker().pack(
    freezeFrame(
      {
        document,
        camera: { position: [0, 0, 3], rotation: [0, 0, 0, 1], near: 0.01, fov: 0.8 },
        world: {
          id: 'signal',
          revision: 0,
          lights: [],
          textures: [],
          environment: { 'lamp.power': 2 },
          surfaces: [{ id: 'lamp', program: 'signal.lit', ...(!partial && { alphaCutoff: 0.5 }) }],
          meshes: [
            {
              id: 'face',
              positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0),
              normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
              indices: Uint32Array.of(0, 1, 2),
            },
          ],
          instances: [{ id: 'one', mesh: 'face', surface: 'lamp', position: [0, 0, 0] }],
        },
      },
      { time, size: [4, 6] },
    ),
  )
}
test('a restored material reads nested world slots in dependency order, independently of motion and runtime inputs', () => {
  const a = fixture(0, 0.12),
    b = fixture(0.5, 0.12),
    c = fixture(0, 0.17)
  assert.equal(a.shaderKey, b.shaderKey)
  assert.notDeepEqual(a.scene, b.scene)
  for (const api of ['webgpu', 'webgl2'] as const) {
    const program = kernel(api, a)
    assert.equal(kernel(api, b), program)
    assert.notEqual(kernel(api, c), program)
    const guide = kernel(api, a, true)
    const start = api === 'webgpu' ? 'fn field' : 'float field'
    assert.ok(program.indexOf(start + '1(') >= 0)
    assert.ok(program.indexOf(start + '1(') < program.indexOf(start + '0('))
    assert.ok(program.includes('field1(p)'))
    for (const source of [program, guide]) {
      assert.doesNotMatch(source, /lamp\.power|signal\.phase|signal\.power|undefined|NaN/)
      assert.ok(source.includes('passes('))
      assert.ok(source.includes('triangleHit('))
      if (api === 'webgl2') {
        assert.match(source, /^#version 300 es/)
        assert.doesNotMatch(source, /\b(var|fn|f32|vec3u|vec3f|u32)\b/)
      }
    }
    assert.match(program, /integrate\(/)
    assert.doesNotMatch(guide, /uniformAt\(key,12u\)/)
  }
})
test('fractional coverage chooses the nearest sheet and uses a path-addressed draw for each pass', () => {
  const p = fixture(0, 0.25, true)
  const cutout = fixture(0, 0.25)
  for (const api of ['webgpu', 'webgl2'] as const) {
    const program = kernel(api, p)
    assert.match(program, /closest\(segment,primary,shadow,false\)/)
    assert.match(program, /fmix\(fmix\(address\^depth\)\^sheet\)/)
    assert.match(program, /m\.emission\*=sat\(m\.alpha\)/)
    assert.match(kernel(api, p, true), /m\.alpha>=0\.5/)
    assert.doesNotMatch(kernel(api, cutout), /\^sheet/)
  }
})
test('unsupported texture and unknown evaluator reject before compilation on both paths', () => {
  const p = fixture(0, 0.25)
  const changed = JSON.parse(render.serialize(p.document))
  changed.materials[0].graph.steps[0].params.evaluator = 'rgb@3'
  for (const api of ['webgpu', 'webgl2'] as const) {
    for (const invalid of [
      { ...p, surfaces: [{ ...p.surfaces[0], textures: { baseColor: 'missing' } }] },
      { ...p, document: render.parse(JSON.stringify(changed)) },
    ]) {
      assert.throws(
        () => kernel(api, invalid),
        (e) => e instanceof EngineFault && e.data.code === 'render.trace.capability',
      )
    }
  }
})

test('a zero-relief layer cannot silently cover an already displaced surface', () => {
  const base = surface.of({ color: [0.15, 0.2, 0.25] })
  const displace = (s: typeof base) =>
    surface.displace(s, 0.5, { gain: 0, amplitudeM: 0.001, datumM: 0 })
  const cover = (s: typeof base) => surface.layers(s, layer(surface.of({ metallic: 1 }), 0.5))
  const p = fixture(0, 0.25)
  const lowered = (s: typeof base) => ({
    ...p,
    widths: [0.0005],
    document: render.define('validation', physicalMaterial('signal.lit', s)),
  })
  for (const api of ['webgpu', 'webgl2'] as const) {
    assert.doesNotThrow(() => kernel(api, lowered(displace(cover(base)))))
    assert.throws(
      () => kernel(api, lowered(cover(displace(base)))),
      (e) => e instanceof EngineFault && e.data.code === 'render.trace.capability',
    )
  }
})

test('a device uses one row pitch for both packed textures regardless of scene size', () => {
  const p = fixture(0, 0.12)
  for (const limit of [2048, 3072, 4096, 16384]) {
    const textures = textureLayout(limit)
    const { columns, shift } = textures
    assert.equal(columns, Math.min(limit, 4096))
    assert(Object.isFrozen(textures))
    for (const n of [
      1,
      columns - 1,
      columns,
      columns + 1,
      columns * 3 + 15,
      columns * Math.min(limit, 4096) - 1,
    ]) {
      const width = Math.min(n, columns)
      for (const i of [0, 1, columns - 1, columns, columns + 1, n - 1]) {
        if (i >= n) continue
        const xy =
          shift === null ? [i % columns, Math.floor(i / columns)] : [i & (columns - 1), i >> shift]
        assert.deepEqual(xy, [i % width, Math.floor(i / width)])
      }
    }
    for (const guide of [true, false]) {
      const text = kernel('webgl2', p, guide, { textures })
      const address =
        shift === null ? `ivec2(i%${columns},i/${columns})` : `ivec2(i&${columns - 1},i>>${shift})`
      assert(text.includes(address))
      assert.doesNotMatch(text, /textureSize\((dataTex|paramTex)/)
      assert(text.includes('texelFetch(dataTex,tableAddress(i),0)'))
      assert(text.includes('texelFetch(paramTex,tableAddress(i),0)'))
      assert.equal(kernel('webgpu', p, guide, { textures }), kernel('webgpu', p, guide))
    }
  }
  assert.deepEqual(textureLayout(), { columns: 4096, shift: 12 })
  assert.deepEqual(textureLayout(3072), { columns: 3072, shift: null })
  for (const limit of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => textureLayout(limit), /Invalid texture size/)
})
