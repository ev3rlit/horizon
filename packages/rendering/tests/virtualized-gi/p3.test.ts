import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render, type Document } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import * as lighting from '@everlight/rendering/lighting'
import { linkProgram } from '../../src/shader'
import { recordingCapabilities } from '../../src/device/recording'
import * as room from '../gpu/lighting.world'
import { freezeFrame } from '../../src/offline/frame'

const measured = (field: Document) =>
  lighting.compose(
    room.lit('measurement'),
    render.define('layers', field, lighting.layers({ hybrid: true, virtual: true })),
  )
const planOf = (field: Document) => render.compile(measured(field), recordingCapabilities)
const field = lighting.virtualized()

for (const compute of [false, true])
  test('P3 native lookup and diagnostic link the same support code, compute=' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const policy = render.define(
        'survey',
        field,
        lighting.horizon(),
        lighting.horizonExposure({ stops: 5.75 }),
      )
      const plan = render.compile(render.parse(render.serialize(measured(policy))), device.capabilities)
      const code = (id: string) => {
        const row = plan.passes.find((x) => x.pass.id === id)!
        const linked = linkProgram(row, 0, plan, compute ? 'wgsl' : 'glsl')
        return linked.wgsl?.source.code ?? linked.glsl!.fragment.code
      }
      for (const id of [
        'lighting.observeSurface',
        'lighting.collectReceivers',
        'lighting.layerDirect',
        'lighting.layerAmbient',
        'lighting.layerTotal',
        'lighting.layerBackground',
      ])
        assert(code(id))
      for (const id of ['lighting.ambient', 'lighting.layerIndirect']) {
        const text = code(id)
        for (const name of [
          'surface_shares',
          'receiver_token',
          'receiver_normal',
          'receiver_depth',
          'cell_charts',
          'cell_visibility',
          'lighting_support',
        ])
          assert(text.includes(name), name)
      }
      const diagnostic = code('lighting.layerIndirect')
      assert.match(diagnostic, /hit_irradiance/)
      assert.match(diagnostic, /open_irradiance/)
      assert.doesNotMatch(code('lighting.layerTotal'), /hit_irradiance|hit_atlas/)
      const single = code('probes.face0')
      assert.match(single, /capture_lights/)
      assert.doesNotMatch(single, /probe_irradiance|receiver_token|cell_atlas|hit_atlas/)
      const b = render.compile(
        lighting.compose(room.lit('b'), lighting.progressive()),
        device.capabilities,
      )
      const original = b.modules.find((m) => m.id === 'probes.capture')!
      assert(original.uses?.includes('probe.irradiance'))
      assert.match(original.code, /previous=probe_irradiance/)
    } finally {
      device.dispose()
    }
  })

test('P3 unobserved, partial, parent, dark and sky samples preserve the native denominator and independent signal', async () => {
  const plan = planOf(field)
  const layers: Record<string, number[]> = {
    'lighting.layerEmission': [1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0],
    'lighting.layerTotal': [4, 3, 3, 1, 4, 4, 4, 1, 9.875, 9.875, 9.875, 1, 0, 0, 0, 1, 3, 4, 5, 0],
    'lighting.layerDirect': [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'lighting.layerOpen': [2, 2, 2, 1, 1, 1, 1, 1, 0.375, 0.375, 0.375, 1, 0, 0, 0, 1, 0, 0, 0, 0],
    'lighting.layerIndirect': [0, 0, 0, 0, 3, 3, 3, 0.5, 9.5, 9.5, 9.5, 0.75, 0, 0, 0, 1, 0, 0, 0, 0],
    'lighting.layerSource': [0, 0, 0, 1, 1, 0.25, 0, 1, 32, 0.25, 0, 1, 4, 0.25, 0, 1, 0, 0, 0, 0],
    'lighting.layerBackground': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 4, 5, 1],
  }
  const view = {
    plan,
    capture: async (id: string) => ({
      width: 5,
      height: 1,
      channels: 4,
      data: new Float32Array(layers[id]),
    }),
  }
  const support = await lighting.readConfidence(view)
  assert.deepEqual([...support.surface], [1, 1, 1, 1, 0])
  assert.deepEqual([...support.confidence], [0, 0.5, 0.75, 1, 0])
  assert.deepEqual([...support.row], [-1, 0, 31, 3, -1])
  const sample = await lighting.readLayers(view)
  for (let i = 0; i < sample.total.length; i++)
    assert.equal(sample.total[i], sample.emission[i] + sample.direct[i] + sample.indirect[i])
  layers['lighting.layerTotal'][0] = 0
  const corrupt = await lighting.readLayers(view)
  assert.equal(corrupt.direct[0], 3)
  assert.equal(corrupt.total[0], 0)
  layers['lighting.layerSource'][5] = 1.0
  await assert.rejects(lighting.readConfidence(view), /weight/)
})

test('P3 equivalent writers survive renaming. Wrong dependencies, units, equations or diagnostic sources are refused', async () => {
  const role = lighting.irradiance({ reconstruction: 'surface' })
  const source = role.implementations[0].modules![0]
  const replaced = (options: Partial<typeof source>) =>
    render.define(
      'replacement',
      field,
      render.override(
        render.extend(role, render.remove(source.id, 'module'), { ...source, ...options }),
      ),
    )
  const plan = planOf(replaced({ id: 'test.surfaceDiffuse' }))
  await assert.rejects(
    lighting.readConfidence({
      plan,
      capture: async () => {
        throw Error('capture reached')
      },
    }),
    /capture reached/,
  )
  assert.throws(() => planOf(replaced({ code: source.code.replace('rgb/support', 'rgb') })), /disagree/)
  assert.throws(() => planOf(replaced({ uses: ['lighting.lookup'] })), /disagree/)
  const raw = JSON.parse(render.serialize(measured(field)))
  const named = (id: string) => raw.features.find((f: { id: string }) => f.id === id).implementations[0]
  const slot = named('lighting.slots').slots.find((s: { id: string }) => s.id === 'sky.irradiance')
  slot.unit = 'cd/m^2'
  const compile = () => render.compile(render.parse(JSON.stringify(raw)), recordingCapabilities)
  assert.throws(compile, /unit/)
  slot.unit = 'lx'
  const pass = named('lighting.layers').passes.find(
    (p: { id: string }) => p.id === 'lighting.layerIndirect',
  )
  pass.reads[1].resource = 'lighting.atlas'
  assert.throws(compile, /Measurement reads/)
  assert.throws(() => lighting.layers({ virtual: true }), /hybrid bank/)
  assert.throws(
    () =>
      render.compile(
        render.define(
          'bad',
          lighting.compose(room.lit('bad'), field),
          lighting.layers({ hybrid: true }),
        ),
        recordingCapabilities,
      ),
    /Measurement/,
  )
})

test('P3 removing visibility leaves the zero fallback, while removing reflection drops all filters', () => {
  const noVisibility = planOf(
    render.define('withoutVisibility', field, render.remove(lighting.visibility.id, 'feature')),
  )
  assert(!noVisibility.modules.some((m) => m.fills === 'lighting.support'))
  assert(noVisibility.modules.some((m) => m.fills === 'environment.probes'))
  const off = render.define('withoutReflection', field, render.remove(lighting.reflection.id, 'feature'))
  const noReflection = planOf(off)
  assert(!noReflection.modules.some((m) => m.fills === 'environment.probes'))
  assert(!noReflection.passes.some((x) => x.pass.id.startsWith('lighting.filter')))
  assert(noReflection.modules.some((m) => m.fills === 'probe.irradiance'))
  assert.equal(
    planOf(render.define('restored', off, lighting.reflection())).passes.filter((p) =>
      p.pass.id.startsWith('lighting.filter'),
    ).length,
    3,
  )
})

test('P4 stable capture lights retain scene order and exclude a moving suffix without mutating the source', () => {
  const projector = lighting.projector()
  const frame = freezeFrame(
    {
      document: room.lit('stable'),
      world: room.sphereWorld(),
      camera: room.sphereCamera,
      size: [1920, 1080],
    },
    { time: 0 },
  )
  const lamp = {
    id: 'lamp',
    kind: 'point' as const,
    position: [0, 1, 0] as const,
    color: [1, 1, 1] as const,
    range: 4,
    candela: 8,
  }
  const lights = [room.sun, lamp, { ...lamp, id: 'moving' }]
  try {
    const a = projector.project(frame, field, { lights, captureLights: ['sun', 'lamp'] })
    assert.throws(
      () => projector.project(frame, field, { lights, captureLights: ['moving'] }),
      /stable prefix/,
    )
    assert.throws(
      () => projector.project(frame, field, { lights, captureLights: ['sun', 'sun'] }),
      /stable prefix/,
    )
    const b = projector.project(frame, field, { lights, captureLights: ['sun', 'lamp'] })
    assert.equal(a.scene.world, b.scene.world)
    assert.deepEqual(b.scene.world.lights, lights)
  } finally {
    projector.dispose()
  }
})
