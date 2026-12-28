import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lookAt, type Camera } from '@everlight/rendering/host'
import { createRecordingDevice } from '@everlight/rendering/device'
import { valleyInputs, valleyFrustum } from './directory'
import { routeAt, valleyPolicy, population, placement } from './input'
import { openValley } from './frame'
function camera(route: 'A' | 'B' | 'C', i: number): Camera {
  const { x, y, z, fov, pitch, yaw } = routeAt(route, i)
  const r = Math.PI / 180
  return {
    position: [x, y, z],
    near: 0.1,
    fov: fov * r,
    rotation: lookAt([x, y, z], [x + Math.sin(yaw * r), y + Math.tan(pitch * r), z - Math.cos(yaw * r)]),
  }
}

test('A original bounds, counted independently of render representatives, use the same frustum for 120 stationary frames', () => {
  const eye = camera('A', 0)
  for (let i = 1; i < 120; i++) assert.deepEqual(camera('A', i), eye)
  const counts = valleyPolicy.sizes.map((size) => valleyFrustum(eye, size))
  assert.deepEqual(counts[0], counts[1])
  assert.equal(counts[0].population, population)
  assert.equal(counts[0].count, 30275185)
  assert.ok(counts[0].enumerated < population / 100)
  assert.ok(counts[0].count >= 10000000)
  const birth = routeAt('C', 120).removed!
  const { x, y, z } = placement(birth)
  const witness: Camera = { position: [x, y, z + 10], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 }
  const before = valleyFrustum(witness, valleyPolicy.sizes[0])
  const after = valleyFrustum(witness, valleyPolicy.sizes[0], birth)
  assert.equal(after.count, before.count - 1)
})
test('A recorded native frame resolves the large directory into actual geometry payloads', async () => {
  const device = createRecordingDevice({ compute: true })
  try {
    const inputs = valleyInputs('standard', { terrain: 'full' })
    const size = valleyPolicy.sizes[0]
    const scene = await openValley(device, size, inputs, camera('A', 0))
    try {
      await scene.frame(0)
      const info = scene.view.inspect()
      assert.deepEqual(info.outputSize, size)
      assert.deepEqual(info.renderSize, size)
      assert.equal(
        inputs.directories[0].roots.reduce((s, r) => s + r.count, 0),
        population,
      )
      const selection = info.far!.selection
      const forms = new Set(selection.draws.map((d) => d.form))
      assert.deepEqual(forms, new Set(['original', 'voxel', 'proxy', 'impostor', 'ring']))
      assert.ok(selection.draws.some((d) => d.status === 'overLimit'))
      assert.ok(selection.draws.filter((d) => d.form === 'proxy').every((d) => d.status === 'overLimit'))
      assert.ok(info.metrics['render.far.instances'] < 200000)
      assert.ok(info.metrics['render.far.branches'] > 0)
      assert.ok(
        info.metrics['render.far.brickTiles'] > 0 && info.metrics['render.far.brickTiles'] <= 4096,
      )
      assert.equal(scene.table().size, info.metrics['render.far.instances'])
      assert.equal(info.far!.counts.directVisible, null)
    } finally {
      scene.dispose()
    }
  } finally {
    device.dispose()
  }
})
test('C deletion and restoration use separate source generations and remove only one owner', async () => {
  const device = createRecordingDevice({ compute: false })
  try {
    const birth = routeAt('C', 120).removed!
    for (const [revision, frame] of [
      [1, 0],
      [2, 120],
      [3, 480],
    ]) {
      const removed = routeAt('C', frame).removed
      const inputs = valleyInputs('standard', { removed, revision, terrain: 'off' })
      const size = valleyPolicy.sizes[1]
      const scene = await openValley(device, size, inputs, camera('C', 0))
      try {
        await scene.frame(0)
        const roots = inputs.directories[0].roots
        assert.equal(
          roots.reduce((s, r) => s + r.count, 0),
          population - Number(removed !== null),
        )
        const table = scene.table()
        const rows = [...table.values()].filter((v) => v.node === '0:0:0')
        assert.equal(rows.length, 400 - Number(removed !== null))
        assert.equal(
          rows.some((v) => v.key === String(birth)),
          removed === null,
        )
        assert.ok(rows.every((v) => v.generation === revision))
        assert.ok(table.size < 200000)
      } finally {
        scene.dispose()
      }
    }
  } finally {
    device.dispose()
  }
})
