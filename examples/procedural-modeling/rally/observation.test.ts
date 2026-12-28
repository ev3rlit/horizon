import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../../../packages/rendering/src/device/recording'
import { render } from '../../../packages/rendering/src'
import { audit } from '../verify-view'
import { buildCar } from './car'
import { base } from './parts'
import { documentFor, showroom, studio } from './scene'
import { camera } from './camera'
import { allocations, editStamp, visibleRevision } from './observation'
test('Edit marker rejects missing calibration or ambiguous pixels', () => {
  const width = 144,
    height = 8,
    data = new Uint8Array(width * height * 4)
  const frame = { width, height, data }
  assert.throws(() => visibleRevision(frame), /Calibration/)
  const revision = 0x823f,
    bits = (revision << 2) | 2
  for (let i = 0; i < 18; i++) data[4 * (4 * width + 8 * i + 4)] = ((bits >> i) & 1) * 255
  assert.equal(visibleRevision(frame), revision)
  data[4 * (4 * width + 4)] = 127
  assert.throws(() => visibleRevision(frame), /Ambiguous/)
})
for (const compute of [false, true])
  test(
    'Edit stamps run after tone mapping and allocation accounting includes live scene, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute }),
        log = audit(device),
        memory = allocations(log.wrapped)
      const renderer = showroom(memory.wrapped)
      const make = studio(),
        car = buildCar()
      const world = make(car.artifact(), base, 'studio')
      const view = await renderer.view({
        id: 'test',
        world: { ...world, environment: { ...world.environment, 'rally.revision': 0 } },
        camera: camera('Bfront'),
        size: [320, 180],
        jitter: false,
        document: render.define('RallyRevision', documentFor('studio'), editStamp),
      })
      try {
        view.render({ time: 0, delta: 1 / 60 })
        const ids = view.plan.passes.map((x) => x.pass.id)
        assert.ok(ids.indexOf('toneMapping.simple') < ids.indexOf('rally.editor.mark'))
        assert.ok(ids.indexOf('rally.editor.mark') < ids.indexOf('present.show'))
        const { peakVehicleBytes, sharedBytes, live } = memory.report()
        assert.ok(
          live['scene.vertices'] > 0 && live['scene.indices'] > 0 && live['scene.colorTextures'] > 0,
        )
        assert.ok(
          peakVehicleBytes >=
            live['scene.vertices'] + live['scene.indices'] + live['scene.colorTextures'],
        )
        assert.ok(sharedBytes > 0)
      } finally {
        view.dispose()
        renderer.dispose()
        assert.equal(log.finish().remaining, 0)
        assert.ok(Object.values(memory.report().live).every((n) => n === 0))
        device.dispose()
      }
    },
  )
test('allocation wrapper preserves non-enumerable device methods and their receiver', async () => {
  const backend = createRecordingDevice()
  const proto = Object.create(backend)
  const instance = Object.create(proto)
  let idle = 0
  Object.defineProperty(proto, 'idle', {
    value: async function () {
      assert.equal(this, instance)
      idle++
    },
  })
  const memory = allocations(instance)
  assert.equal(typeof memory.wrapped.createPipeline, 'function')
  await memory.wrapped.idle()
  assert.equal(idle, 1)
  assert.equal(memory.report().handles, 0)
  memory.wrapped.dispose()
})
