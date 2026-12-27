/// <reference lib="es2024.promise" />
// The recording device uses Promise.withResolvers in Node, like the rendering package tests.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../packages/rendering/src/backend'
import { createRenderer } from '../packages/rendering/src/host'
import { parseDocument, serializeDocument } from '../packages/rendering/src/index'
import { corridor, styledCrate } from '../examples/procedural-modeling/corridor.js'
import { p2Scene, frameStamp } from '../examples/procedural-modeling/p2-scene.js'

test('B01 and B03: a shared coating, per-plate variants and two budgeted metal marks', () => {
  const { artifact } = styledCrate()
  const crate = p2Scene(artifact, { subject: 'crate', seed: 42, pose: 0 })
  assert.ok(crate.world.surfaces.every((s) => s.program === 'workshop'))
  const wall = artifact.instances.findIndex((d) => d.material === 'metal')
  assert.equal(crate.world.surfaces[wall].extra![5], -1)
  for (const seed of [42, 43])
    for (const pose of [0, 1] as const) {
      for (const budget of ['high', 'low'] as const) {
        const c = corridor({ seed, pose, budget })
        const { world } = p2Scene(c.artifact, { subject: 'corridor', seed, pose, sites: c.sites })
        assert.equal(world.lights.filter((l) => l.kind === 'point').length, 8)
        assert.equal(world.surfaces.filter((s) => s.program === 'worklight').length, 8)
        assert.equal(world.surfaces.filter((s) => s.extra![3] === 1).length, budget === 'low' ? 2 : 0)
        for (const [i, s] of world.surfaces.entries()) {
          const draw = c.artifact.instances[i]
          const site = c.sites.find((r) => r.part === draw.part)
          const extra = s.extra!
          assert.equal(extra[4], i + 1)
          assert.equal(extra[7], frameStamp(c.artifact, seed, pose))
          if (!site) continue
          assert.equal(s.program, 'workshop')
          assert.deepEqual(extra.slice(0, 4), [site.variant, site.u, site.v, Number(site.mark)])
          const mesh = world.meshes.find((m) => m.id === draw.mesh.id)!
          for (const [k, index] of draw.mesh.indices.entries()) {
            assert.equal(mesh.indices[k], k)
            assert.equal(Math.round(mesh.colors![4 * k] * 255), 1 + Math.floor(k / 3))
            assert.deepEqual(
              mesh.positions.slice(k * 3, k * 3 + 3),
              draw.mesh.positions.slice(index * 3, index * 3 + 3),
            )
            assert.deepEqual(
              mesh.uvs!.slice(k * 2, k * 2 + 2),
              draw.mesh.uvs!.slice(index * 2, index * 2 + 2),
            )
          }
        }
      }
    }
})

for (const compute of [false, true]) {
  test(
    'B03: draw the real plate, sample the packed buffers and read identity with depth on ' +
      (compute ? 'WGSL' : 'GLSL'),
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device })
      const c = corridor({ seed: 42, pose: 0, budget: 'high' })
      const scene = p2Scene(c.artifact, { subject: 'corridor', seed: 42, pose: 0, sites: c.sites })
      try {
        const view = await renderer.view({
          ...scene,
          id: 'b03',
          document: parseDocument(serializeDocument(scene.document)),
        })
        view.render({ time: 0, delta: 1 / 60, cut: true })
        for (const id of ['workshop.linear', 'workshop.visible', 'geometry.draw', 'lighting.direct']) {
          assert.equal(view.inspect().passes.find((p) => p.pass === id)?.state, 'ran')
        }
        const visibility = device.commands.find(
          (c) => c.kind === 'raster' && c.label === 'workshop.visible',
        )
        assert.ok(visibility?.kind === 'raster')
        assert.equal(visibility.depth?.write, false)
        assert.equal(visibility.depth?.load, 'load')
        assert.match(visibility.depth!.texture, /scene\.depth/)
        const linear = device.commands.find((c) => c.kind === 'raster' && c.label === 'workshop.linear')
        assert.ok(linear?.kind === 'raster')
        const bindings = linear.batches.flatMap((b) => b.bindings.map((r) => r.name))
        for (const name of ['vertices', 'indices', 'meshes', 'scene_instances', 'coats'])
          assert.ok(bindings.includes(name), name)
        for (const [resource, w, h, ch] of [
          ['workshop.linear', 8, 4, 4],
          ['workshop.visible', 1280, 720, 4],
          ['scene.depth', 1280, 720, 1],
        ] as const) {
          const { width, height, channels } = await view.capture(resource)
          assert.deepEqual([width, height, channels], [w, h, ch])
        }
        view.dispose()
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    },
  )
}
