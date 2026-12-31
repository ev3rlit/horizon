import assert from 'node:assert/strict'
import { test } from 'node:test'
import { feature, module, render } from '../../src/index'
import { createRecordingDevice } from '../../src/device/recording'
import * as lighting from '../../src/lighting'
import { createRenderer } from '../../src/host'
import { freezeFrame } from '../../src/offline/frame'
import * as room from '../gpu/lighting.world'

const base = lighting.progressive()
const withReturn = render.define('atrium', base, lighting.horizon())
const removed = render.define('plain', withReturn, render.remove('lighting.horizon', 'feature'))
const restored = render.define('restored', removed, lighting.horizon())
const diagnostic = lighting.layers({ hybrid: true })
const source = {
  document: room.lit('room'),
  world: room.sphereWorld(),
  camera: room.sphereCamera,
  size: [1920, 1080] as const,
}
const frame = freezeFrame(source, { time: 0 })

for (const compute of [true, false]) {
  test(
    'H4 horizon changes only the current eye, has no history, and round trips as a single role, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const rig = lighting.projector()
      const renderer = createRenderer({ device, modules: rig.modules })
      const plan = (doc: typeof base) =>
        render.compile(
          render.parse(render.serialize(lighting.compose(source.document, doc))),
          device.capabilities,
        )
      try {
        const original = plan(base)
        assert.deepEqual(plan(removed).modules, original.modules)
        assert.deepEqual(plan(restored).modules, plan(withReturn).modules)
        const changed = plan(
          render.define('margin', withReturn, render.override(lighting.horizon({ margin: 0.18 }))),
        )
        assert.notDeepEqual(changed.modules, plan(withReturn).modules)
        assert.deepEqual(
          changed.modules.filter((m) => m.fills !== 'lighting.return'),
          plan(withReturn).modules.filter((m) => m.fills !== 'lighting.return'),
        )
        const scene = rig.project(frame, render.define('measure', restored, diagnostic)).scene
        const view = await renderer.view({ id: 'hall', ...scene })
        const read = (id: string) =>
          view.plan.passes.find((r) => r.pass.id === id)!.reads.map((r) => r.read.resource)
        assert(read('horizon.collect').includes('gbuffer.albedo'))
        assert(
          !read('horizon.collect').some(
            (r) => r === 'scene.color' || r.startsWith('probes.') || r === 'lighting.atlas',
          ),
        )
        for (const pass of ['lighting.ambient', 'lighting.layerIndirect'])
          assert(read(pass).includes('horizon.bands'))
        for (const pass of ['lighting.direct', 'probes.face0', 'lighting.partial'])
          assert(!read(pass).some((r) => r.startsWith('horizon.')))
        view.render({ time: 0, delta: 1 / 60 })
        await rig.controller.done()
        assert.deepEqual(view.inspect().renderSize, [1920, 1080])
        const measurement = await lighting.readLayers(view, { x: 640, y: 310, width: 1, height: 1 })
        assert.equal(measurement.total.length, 3)
        view.dispose()
      } finally {
        rig.dispose()
        renderer.dispose()
        device.dispose()
      }
    },
  )
}
test('H4 invalid horizon bounds and duplicate providers are rejected; measurements reject foreign light', async () => {
  for (const margin of [-0.01, NaN, Infinity, 1]) assert.throws(() => lighting.horizon({ margin }))
  const supplier = feature(
    'unknown.bounce',
    { category: 'lighting', description: 'Unknown return source.' },
    module('unknown.material', {
      description: 'Test provider.',
      fills: 'lighting.return',
      code: 'fn lighting_return(n: vec3f) -> vec4f { return vec4f(0.0); }\n',
    }),
  )
  const device = createRecordingDevice({ compute: true })
  const compile = (...parts: (typeof supplier)[]) =>
    render.compile(
      lighting.compose(source.document, render.define('test', base, diagnostic, ...parts)),
      device.capabilities,
    )
  try {
    assert.throws(() => compile(lighting.horizon(), supplier))
    const plan = compile(supplier)
    await assert.rejects(
      lighting.readLayers({
        plan,
        capture: async () => {
          throw Error('unexpected capture')
        },
      }),
      /Cannot separate surface return/,
    )
  } finally {
    device.dispose()
  }
})
test('H4 removing diffuse visibility retains independent box depth rejection', () => {
  const device = createRecordingDevice({ compute: true })
  try {
    const doc = render.define('noVisibility', base, render.remove('lighting.visibility', 'feature'))
    const plan = render.compile(lighting.compose(source.document, doc), device.capabilities)
    assert(!plan.modules.some((m) => m.fills === 'lighting.support'))
    const reflection = plan.modules.find((m) => m.fills === 'environment.probes')!
    assert.match(reflection.code, /cell_visibility/)
    assert(!reflection.code.includes('lighting_support'))
  } finally {
    device.dispose()
  }
})

test('H4 a removable sky meter reads only this view and leaves linear snapshots untouched', () => {
  for (const stops of [-1, Infinity, NaN, 12.5]) assert.throws(() => lighting.horizonExposure({ stops }))
  for (const compute of [true, false]) {
    const device = createRecordingDevice({ compute })
    try {
      const compile = (doc: typeof base) =>
        render.compile(
          render.parse(render.serialize(lighting.compose(source.document, doc))),
          device.capabilities,
        )
      const meter = lighting.horizonExposure({ stops: 5.75 })
      const root = render.define('open', withReturn, diagnostic)
      const corrected = render.define('corrected', root, meter)
      const off = render.define(
        'manual',
        corrected,
        render.remove('lighting.horizonExposure', 'feature'),
      )
      const changed = render.define(
        'changed',
        corrected,
        render.override(lighting.horizonExposure({ stops: 3 })),
      )
      const enabled = compile(corrected)
      const disabled = compile(off)
      const reads = (plan: typeof enabled, id: string) =>
        plan.passes.find((p) => p.pass.id === id)!.reads.map((x) => x.read.resource)
      for (const id of [
        'lighting.layerTotal',
        'lighting.layerIndirect',
        'lighting.layerEmission',
        'lighting.ambient',
        'lighting.direct',
      ]) {
        assert.deepEqual(reads(enabled, id), reads(disabled, id))
      }
      assert(reads(enabled, 'toneMapping.simple').includes('horizon.bands'))
      assert(!reads(disabled, 'toneMapping.simple').includes('horizon.bands'))
      assert.deepEqual(compile(root).modules, disabled.modules)
      assert.deepEqual(compile(render.define('again', off, meter)).modules, enabled.modules)
      assert.notDeepEqual(compile(changed).modules, enabled.modules)
      assert.throws(() => compile(render.define('orphan', base, meter)))
    } finally {
      device.dispose()
    }
  }
})
