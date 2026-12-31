import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, type RenderWorld } from '@everlight/rendering/host'
import * as lighting from '@everlight/rendering/lighting'
import { captureFrame, restoreFrame } from '@everlight/rendering/offline'
import * as scan from '../../../../examples/rendering/spatial-scan/offline'
import { view as observation } from '../../../../examples/rendering/spatial-scan/hybrid-observations'

type Session = ReturnType<typeof lighting.projector>
type Projection = ReturnType<Session['project']>

function pointIntensity(world: RenderWorld, group: string) {
  const points = world.lights.filter((light) => light.id.startsWith(group + '.'))
  assert.ok(points.length > 0)
  return points.reduce((sum, light) => {
    assert.equal(light.kind, 'point')
    return sum + light.candela
  }, 0)
}

function checkEdit(field: string, before: RenderWorld, after: RenderWorld) {
  if (field === 'sunSide') {
    const [a] = before.lights
    const [b] = after.lights
    assert.equal(a.kind, 'directional')
    assert.equal(b.kind, 'directional')
    const [x, y, z] = a.direction
    assert.notEqual(x, 0)
    assert.deepEqual(b, { ...a, direction: [-x, y, z] })
    assert.deepEqual(before.lights.slice(1), after.lights.slice(1))
    assert.deepEqual(before.environment, after.environment)
  } else {
    const input = 'survey.' + field
    assert.deepEqual(after.environment, { ...before.environment, [input]: 0 })
    const group = field === 'gain' ? 'scan' : 'seam'
    assert.ok(pointIntensity(before, group) > 0)
    assert.equal(pointIntensity(after, group), 0)
    if (field === 'seam') assert.equal(pointIntensity(before, 'scan'), pointIntensity(after, 'scan'))
  }
}

// Exercise both lowering routes through the public session and host. A recording
// device verifies resource sizes and submissions, not GPU timings or image quality.
async function replay(session: Session, frames: readonly Projection[], compute: boolean) {
  const device = createRecordingDevice({ compute })
  const renderer = createRenderer({ device, modules: session.modules })
  try {
    let previous = frames[0].scene
    const view = await renderer.view({ id: 'survey', ...previous, scale: [1, 1] })
    for (const { scene, time } of frames) {
      const { world, camera, document, size } = scene
      if (previous !== scene) {
        await view.update({
          camera,
          size,
          ...(previous.document === document ? {} : { document }),
          ...(previous.world === world ? {} : { world }),
        })
      }
      previous = scene
      view.render({ time, delta: 1 / 60 })
      const report = view.inspect()
      const hybrid = document.features.some((f) => f.id === 'lighting.volume')
      assert.deepEqual(report.renderSize, size)
      assert.deepEqual(report.outputSize, size)
      for (const id of ['scene.depth', 'gbuffer.albedo', 'scene.color', 'display.color']) {
        const target = report.resources.find((r) => r.id === id)
        assert.deepEqual(target?.size.slice(0, 2), size, id)
      }
      assert.ok(view.plan.modules.some((m) => m.fills === 'sun.visibility'))
      assert.equal(
        view.plan.modules.some((m) => m.fills === 'probe.irradiance'),
        hybrid,
      )
      assert.equal(
        report.resources.some((r) => r.id === 'lighting.atlas'),
        hybrid,
      )
      if (hybrid) {
        session.controller.observe(report)
        await session.controller.done()
        assert.ok(session.controller.inspect())
      } else await device.idle()
    }
  } finally {
    renderer.dispose()
    device.dispose()
  }
  assert.deepEqual(device.live, [])
}

for (const id of ['tower-fhd', 'basin-fhd', 'detail']) {
  const { size, field, values, shot, detail } = observation(id)
  test(
    'H7 ' + id + ' retains displaced meshes through A → B → ' + field + ' edit → undo → A',
    async () => {
      const session = lighting.projector()
      const direct = lighting.direct(),
        hybrid = lighting.progressive()
      const frame = (value: number) => scan.scanFrame(shot, { size, detail, time: 7.68, [field]: value })
      const project = (f: ReturnType<typeof frame>, policy = hybrid) =>
        session.project(f, policy, scan.rasterBindings(f))
      try {
        const original = frame(values[0])
        const a = project(original, direct)
        const b = project(original)
        assert.equal(a.sourceKey, b.sourceKey)
        assert.equal(a.viewKey, b.viewKey)
        assert.ok(a.scene.world === b.scene.world)
        assert.deepEqual(a.scene.camera, b.scene.camera)
        assert.deepEqual(a.scene.document.materials, b.scene.document.materials)
        for (const feature of direct.features) {
          const from = (p: Projection) => p.scene.document.features.find((f) => f.id === feature.id)
          assert.ok(from(a))
          assert.deepEqual(from(a), from(b))
        }
        const edit = project(frame(values[2]))
        const restored = frame(values[3])
        const undo = project(restored)
        const back = project(restored, direct)
        assert.notEqual(edit.viewKey, b.viewKey)
        assert.equal(undo.viewKey, b.viewKey)
        assert.equal(undo.sourceKey, b.sourceKey)
        assert.ok(edit.stats.revision > b.stats.revision && undo.stats.revision > edit.stats.revision)
        assert.ok(edit.scene.document === b.scene.document && undo.scene.document === b.scene.document)
        assert.ok(back.scene.world === undo.scene.world)
        checkEdit(field, b.scene.world, edit.scene.world)
        assert.deepEqual(undo.scene.world.lights, b.scene.world.lights)
        assert.deepEqual(undo.scene.world.environment, b.scene.world.environment)
        const frames = [a, b, edit, undo, back]
        for (const next of frames) {
          assert.equal(next.stats.rebuilds, 1)
          assert.ok(next.scene.world.meshes === a.scene.world.meshes)
          assert.deepEqual(next.scene.size, size)
          assert.deepEqual(next.scene.camera, a.scene.camera)
        }
        for (const compute of [true, false]) await replay(session, frames, compute)
      } finally {
        session.dispose()
      }
    },
  )
}

test('H7 rejects a scaled native frame in both policies and can still display the original', () => {
  const session = lighting.projector()
  try {
    const original = scan.scanFrame(0, { size: [1080, 1920] })
    const captured = captureFrame(original)
    const scaled = restoreFrame({ ...captured, scene: { ...captured.scene, scale: [0.5, 0.5] } })
    for (const policy of [lighting.direct(), lighting.progressive()]) {
      assert.throws(() => session.project(scaled, policy), /native grid/)
      const valid = session.project(original, policy, scan.rasterBindings(original))
      assert.equal(valid.stats.rebuilds, 1)
      assert.deepEqual(valid.scene.size, [1080, 1920])
    }
  } finally {
    session.dispose()
  }
})
