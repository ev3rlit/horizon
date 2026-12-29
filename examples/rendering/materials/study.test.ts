import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, rotate } from '@everlight/rendering/host'
import { staticMaterialMaps } from '@everlight/rendering/material'
import { wallStudy, type WallMaps } from './study-scene'

function control(r: number): WallMaps {
  const { slots, textures } = staticMaterialMaps('chart', {
    width: 1,
    height: 1,
    extentM: [1.15, 1.15],
    color: [r, 0.5, 0.5],
    normal: [0, 0.6, 0.8],
    roughness: [0.75],
  })
  return {
    slots,
    textures: textures.map((t) => ({ ...t, pixels: Buffer.from(t.pixels).toString('base64') })),
  }
}

test('wall studies differ only in the chart and keep the positive tangent-y convention', () => {
  const first = wallStudy(control(0.2)),
    second = wallStudy(control(0.7))
  assert.deepEqual(first.camera, second.camera)
  const { textures: a, ...worldA } = first.world,
    { textures: b, ...worldB } = second.world
  assert.deepEqual(worldA, worldB)
  assert.notDeepEqual(a, b)
  assert.deepEqual(first.document, second.document)
  const rotation = first.world.instances[0].rotation!
  assert.ok(rotate(rotation, [0, 1, 0])[2] > 0.999)
  assert.ok(rotate(rotation, [0, 0, -1])[1] > 0.999)
  assert.equal(first.world.meshes[0].tangents?.[3], 1)
  assert.equal(a.find((t) => t.id === 'chart/normal')?.pixels[1], 204)
})

for (const compute of [false, true])
  test('record the full wall study, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    const { document, world, camera, modules } = wallStudy(control(0.5))
    const renderer = createRenderer({ device, modules })
    try {
      const view = await renderer.view({ id: 'study', world, document, camera, size: [64, 64] })
      view.render({ time: 0, delta: 1 / 60, cut: true })
      await device.idle()
      assert.equal(view.inspect().execution.submitted, 1)
      assert.ok(view.inspect().passes.some((p) => p.pass === 'scene.upload' && p.state === 'ran'))
    } finally {
      renderer.dispose()
    }
  })
