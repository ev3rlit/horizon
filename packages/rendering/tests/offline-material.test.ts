import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { declareField, fields } from '../src/features/field'
import { field } from '../src/features/material/field'
import { point } from '../src/features/material/point'
import { materialPrimitives } from '../src/features/material/primitives'
import { materialSampler } from '../src/features/material/sample'
import { materialSource } from '../src/features/material/source'
import { color, surface } from '../src/features/material/surface'
import type { Document } from '../src/ir/types'
import { freezeFrame, linkFrame } from '../src/offline/frame'
import { prepareGeometry } from '../src/offline/geometry'
import {
  bindHeight,
  linkMaterials,
  physicalMaterial,
  rest,
  type HeightBinding,
} from '../src/offline/material'
import type { RenderWorld } from '../src/offline/types'
import { render } from '../src/render'

const world: RenderWorld = {
  id: 'workshop',
  revision: 0,
  meshes: [
    {
      id: 'plate',
      positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
      normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
      uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1),
      indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
    },
  ],
  instances: [{ id: 'panel', mesh: 'plate', surface: 'steel', position: [0, 0, 0.75] }],
  surfaces: [{ id: 'steel', program: 'brushed' }],
  textures: [],
  lights: [],
  environment: { 'lamp.power': 4 },
}
const camera = { position: [0, 0, 2], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 } as const
const reopen = (coat: Parameters<typeof physicalMaterial>[1], ...sources: Document[]) => {
  const original = render.define(
    'workshop',
    physicalMaterial('brushed', coat, { doubleSided: true }),
    ...sources,
  )
  const stored = render.serialize(original)
  const doc = render.parse(stored)
  assert.equal(render.serialize(doc), stored)
  return doc
}
const link = (doc: Document, bindings: readonly HeightBinding[] = []) =>
  linkMaterials(doc, world, bindings, false)
const rejects = (reason: string, work: () => unknown) =>
  assert.throws(work, (e: unknown) => {
    if (!(e instanceof EngineFault)) return false
    assert.equal(e.data.code, 'render.' + reason)
    assert.ok(e.path.length)
    return true
  })
const hit = prepareGeometry(world).intersect([0.25, 0.5, 2], [0, 0, -1], 0, 3)!
const contract = { range: [0, 1], unit: '1', slot: true } as const
const steel = bindHeight('steel', { bounds: [-0.004, 0.004], maxEdgeM: 0.5 })
const shape = { gain: 0, amplitudeM: 0.004 }

test('a composed material keeps source paths and evaluator versions through JSON', () => {
  const source = materialSource({ functions: materialPrimitives })
  const plan = source.resolve({
    id: 'panel',
    body: {
      version: 1,
      compose: [
        { use: 'surface@1', options: { as: 'alloy', color: [0.1, 0.3, 0.6], roughness: 0.625 } },
        {
          use: 'displace@1',
          options: { as: 'finish', from: { ref: 'alloy', port: 'value' }, amount: 0.75, ...shape },
        },
      ],
    },
    out: { ref: 'finish', port: 'value' },
  })
  assert.ok(plan.ok)
  const doc = reopen(plan.value)
  const graph = doc.materials[0].graph!
  assert.deepEqual(
    graph.steps.map((s) => JSON.parse(String(s.params.origin))),
    plan.value.stepOrigins,
  )
  const { shade, heights } = link(doc, [steel])
  assert.deepEqual(shade(hit, 0.01).base, [0.1, 0.3, 0.6])
  assert.equal(heights.get('steel')!.sample(hit), 0.002)
  const invalid = JSON.parse(render.serialize(doc))
  invalid.materials[0].graph.steps[graph.result].params.evaluator = 'displace@2'
  rejects('op.unsupported', () => link(render.parse(JSON.stringify(invalid)), [steel]))
})

test('a zero facing direction is rejected at authoring and when reopening a modified graph', () => {
  rejects('parameter', () => field.facing([0, 0, 0]))
  const doc = reopen(surface.of({ roughness: field.facing() }))
  const step = doc.materials[0].graph!.steps.findIndex((s) => s.params.evaluator === 'facing@1')
  const invalid = JSON.parse(render.serialize(doc))
  invalid.materials[0].graph.steps[step].params.operands = [0, 0, 0]
  rejects('parameter', () => link(render.parse(JSON.stringify(invalid))))
})

test('a serialized coating shades a translated 3D hit in world, rest, UV and normal coordinates', () => {
  const coat = surface.of({
    color: color.scale([1, 0, 0], field.coordinate('z')),
    metallic: field.coordinate('z', point.object({ shared: true })),
    roughness: field.coordinate('x', point.uv()),
    alpha: field.facing([0, 0, 8]),
    emissive: color.scale([0, 1, 0], field.input('lamp.power')),
  })
  const doc = reopen(coat)
  const { shade, emits } = link(doc)
  assert.ok(emits(hit.surface))
  const read = shade(hit, 0.01)
  assert.deepEqual(read.base, [0.75, 0, 0])
  assert.equal(read.roughness, 0.25)
  assert.equal(read.metallic, 0)
  assert.equal(read.alpha, 1)
  assert.deepEqual(read.emission, [0, 4, 0])
  assert.equal(read.doubleSided, true)
  const changed = shade({ ...hit, rest: [1, 1, 0.625], uv: [0.125, 0.75], normal: [1, 0, 0] }, 0.01)
  assert.equal(changed.metallic, 0.625)
  assert.equal(changed.roughness, 0.125)
  assert.equal(changed.alpha, 0)
  assert.deepEqual(changed.base, read.base)
  const coupon = materialSampler(surface.of({ roughness: field.coordinate('z') }))
  assert.equal(coupon(1, 2, 0.01).roughness, 0)
  assert.equal(coupon(1, 2, 0.01, { ...hit, slot: () => 0 }).roughness, 0.75)
})

test('a nested field slot reads the 3D hit and frozen inputs, clamps its range and isolates sessions', () => {
  const doc = reopen(
    surface.of({ roughness: field.slot('dust.cover') }),
    declareField('dust.source', fields.coordinate('z'), contract),
    declareField(
      'dust.cover',
      fields.add(fields.slot('dust.source'), fields.input('dust.bias')),
      contract,
    ),
  )
  const compile = (bias: number) =>
    linkFrame(
      freezeFrame(
        { world, document: doc, camera },
        { time: 0, size: [8, 8], inputs: { 'dust.bias': bias } },
      ),
    )
  const dry = compile(-0.25),
    wet = compile(0.5)
  assert.equal(dry.shade(hit, 0.01).roughness, 0.5)
  assert.equal(wet.shade(hit, 0.01).roughness, 1)
  assert.equal(dry.shade(hit, 0.01).roughness, 0.5)
  assert.equal(dry.shade({ ...hit, position: [1, 0, 0.125] }, 0.01).roughness, 0)
  rejects('frame.input', () => link(doc))
})

test('unsupported hit operations, missing dependencies and incompatible field contracts fail at link time', () => {
  const coat = surface.of({ roughness: field.slot('dust.cover') })
  const provider = (overrides: Parameters<typeof declareField>[2]) =>
    declareField('dust.cover', 0.5, overrides)
  rejects('field.missing', () => link(reopen(coat)))
  rejects('field.missing', () =>
    link(reopen(coat, declareField('dust.cover', fields.slot('dust.source'), contract))),
  )
  rejects('field.cycle', () =>
    link(reopen(coat, declareField('dust.cover', fields.slot('dust.cover'), contract))),
  )
  rejects('type.unit', () => link(reopen(coat, provider({ ...contract, unit: 'm' }))))
  rejects('type.unit', () => link(reopen(coat, provider({ ...contract, space: 'world-xz' }))))
  rejects('op.version', () => link(reopen(coat, provider({ ...contract, version: 2 }))))
  rejects('op.unsupported', () => link(reopen(surface.of({ roughness: field.extra(1) }))))
  rejects('filter.unsupported', () => link(reopen(surface.of({ roughness: field.curvature() }))))
  rejects('frame.input', () => link(reopen(surface.of({ roughness: field.input('dust.bias') }))))
})

test('rest edge wear changes the actual geometry and stays independent of lighting and ray width', () => {
  const edge = rest.edgeDistance()
  const coat = surface.displace(
    surface.of({ roughness: edge, metallic: field.coordinate('z') }),
    field.multiply(edge, 2),
    shape,
  )
  const doc = reopen(coat)
  const { heights, shade } = link(doc, [steel])
  const height = heights.get('steel')!
  assert.equal(height.edgeColor, true)
  assert.equal(height.sample({ ...hit, edgeM: 0 }), -0.004)
  assert.equal(height.sample({ ...hit, edgeM: 0.5 }), 0.004)
  const geometry = prepareGeometry(world, { heights })
  const center = geometry.intersect([0.5, 0.5, 2], [0, 0, -1], 0, 3)!
  assert.ok(Math.abs(center.position[2] - 0.754) < 1e-5)
  assert.equal(center.rest[2], 0)
  assert.equal(shade(center, 0.1).metallic, center.position[2])
  assert.equal(shade(center, 0.1).roughness, 0.5)
  assert.deepEqual(shade(center, 0.1), shade(center, 0.00001))
})

test('wear confined to the coating still requests the raster rest-edge attribute', () => {
  const coat = surface.displace(surface.of({ roughness: rest.edgeDistance() }), 0.5, shape)
  const { heights } = link(reopen(coat), [steel])
  assert.equal(heights.get('steel')!.edgeColor, true)
  const cut = prepareGeometry(world, { heights })
  const mesh = cut.world.meshes.find((m) => m.id === cut.world.instances[0].mesh)!
  assert.ok(mesh.colors?.some((v, i) => i % 4 === 0 && v === 0.5))
})

test('height binding rejects cycles, unbounded intervals, unknown targets and duplicate declarations', () => {
  const base = surface.of()
  const carved = surface.displace(base, 0.5, shape)
  const doc = reopen(carved)
  for (const branch of [field.coordinate('z'), field.facing()]) {
    rejects('geometry.cycle', () => link(reopen(surface.displace(base, branch, shape)), [steel]))
  }
  rejects('geometry.bounds', () => link(doc, [{ ...steel, bounds: [0, 0.004] }]))
  rejects('geometry.bounds', () => link(doc, [{ ...steel, surface: 'copper' }]))
  rejects('geometry.bounds', () => link(reopen(base), [steel]))
  rejects('geometry.bounds', () => link(reopen(surface.of({ roughness: rest.edgeDistance() }))))
  rejects('geometry.bounds', () => link(reopen(surface.displace(carved, 0.5, shape)), [steel]))
  rejects('geometry.bounds', () =>
    link(reopen(surface.displace(base, 0.5, { ...shape, gain: 1 })), [steel]),
  )
  for (const heights of [[steel, steel], [{ ...steel, widthM: 0 }], [{ ...steel, maxEdgeM: Infinity }]])
    rejects('geometry.bounds', () =>
      freezeFrame({ world, document: doc, camera }, { time: 0, size: [1, 1], heights }),
    )
})
