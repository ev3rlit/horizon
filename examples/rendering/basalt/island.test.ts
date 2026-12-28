import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { coast, footing, lens, path, survey, vantage, white } from './island'
import { basalt } from './scene'
import { layers } from './geometry'

const island = survey()

test('each accepted root belongs to a single seeded cell and follows the same terrain as the eye', () => {
  const seen = new Uint8Array(coast.side ** 2)
  let rocks = 0,
    clumps = 0
  for (const cell of island.chunks) {
    const roots = cell.roots
    rocks += cell.rocks.length / 8
    for (let i = 0; i < roots.length; i += 8) {
      const x = roots[i],
        z = roots[i + 2]
      // Float32 storage can round a point directly onto the next cell. The
      // source identity comes from the seed, not the rounded boundary alone.
      const owner = (p: number) => (Number.isInteger(p * 2) ? [p * 2 - 1, p * 2] : [Math.floor(p * 2)])
      const a = owner(x),
        b = owner(z)
      const id = a
        .flatMap((u) => b.map((v) => [u, v]))
        .find(
          ([u, v]) =>
            Math.fround((u + white(u, v, coast.seed + 2)) * 0.5) === x &&
            Math.fround((v + white(u, v, coast.seed + 3)) * 0.5) === z,
        )
      assert.ok(id)
      const at = (id[1] + coast.side / 2) * coast.side + id[0] + coast.side / 2
      assert.equal(seen[at], 0)
      seen[at] = 1
      assert.ok(Math.abs(roots[i + 1] - island.height(x, z)) < 0.001)
      assert.ok(roots[i + 3] > 0 && roots[i + 6] >= 0)
      clumps++
    }
  }
  assert.ok(rocks >= 200000)
  assert.equal(rocks, island.rockCount)
  assert.equal(clumps, island.clumps)
  assert.equal(clumps * coast.shoots, island.plumes)
  assert.ok(island.plumes >= 1000000)
})

test('the continuous ridge passage clears the gate and opens onto lower terrain', () => {
  const walk = footing(island)
  const entry = vantage(4, 0),
    crest = vantage(4, 12),
    end = vantage(4, 24)
  assert.ok(island.height(crest.x, crest.z) > island.height(entry.x, entry.z) + 2)
  assert.ok(island.height(crest.x, crest.z) > island.height(end.x, end.z) + 2)
  let previous = lens(entry, island)
  for (let i = 0; i <= 480; i++) {
    const pose = vantage(4, i * 0.1),
      next = lens(pose, island)
    assert.equal(pose.x, path(pose.z))
    assert.ok(walk.clear(pose.x, pose.z, pose.height))
    const [a, b, c] = next.position.map((v, k) => v - previous.position[k])
    assert.ok(Math.hypot(a, b, c) < 0.35)
    previous = next
  }
  assert.deepEqual(vantage(4, 48), entry)
  assert.deepEqual(vantage(-1), vantage(1))
})
test('the free camera slides at eye level and can cross the same stone at altitude', () => {
  const walk = footing(island)
  const pose = { ...vantage(1), x: 0, z: 3.2 }
  walk.step(pose, -4, 0, 0)
  assert.ok(pose.x < 0 && pose.x > -2.7)
  assert.ok(walk.clear(pose.x, pose.z, pose.height))
  walk.step(pose, -2.7 - pose.x, 0, 6)
  assert.ok(Math.abs(pose.x + 2.7) < 0.001)
  const prior = pose.height
  walk.step(pose, 0, 0, -6)
  assert.equal(pose.height, prior)
})

for (const compute of [true, false]) {
  for (const height of [1080, 2160]) {
    test(`recorded ${compute ? 'WGSL' : 'GLSL'} ${height}p reuses root buffers when wind, clock or plume height changes`, async () => {
      const device = createRecordingDevice({ compute })
      const scene = basalt(island)
      const renderer = scene.mount(device)
      const pose = vantage(1)
      const size = [(height * 16) / 9, height] as const
      const camera = scene.cameraAt(pose, 0, true, 1)
      const initial = layers.map((id) => scene.visible.read(id))
      try {
        const view = await renderer.view({ ...scene.view, camera, size })
        for (const [i, [time, wind, scale]] of (
          [
            [0, true, 1],
            [0, false, 0.65],
            [1, true, 1],
          ] as const
        ).entries()) {
          const lens = scene.cameraAt(pose, time, wind, scale)
          assert.deepEqual(lens, camera)
          for (let k = 0; k < layers.length; k++) assert.equal(initial[k], scene.visible.read(layers[k]))
          await view.update({ camera: lens, jitter: false })
          device.clear()
          view.render({ time, delta: i === 2 ? 1 : 0, cut: i === 0 })
          const report = view.inspect()
          const active = report.passes.filter((v) => v.state === 'ran').map((v) => v.pass)
          assert.deepEqual(report.renderSize, size)
          assert.equal(active.includes('mapIsland'), i === 0)
          for (const id of ['slope', 'offshore', ...layers, 'atmosphere', 'develop', 'display'])
            assert.ok(active.includes(id), id)
          const writes = device.commands.filter(
            (c) => c.kind === 'writeBuffer' && c.buffer.includes('Roots'),
          )
          assert.equal(writes.length, i === 0 ? layers.length : 0)
          assert.equal(device.commands.filter((c) => c.kind === 'submit').length, 1)
        }
      } finally {
        renderer.dispose()
        device.dispose()
      }
    })
  }
}
