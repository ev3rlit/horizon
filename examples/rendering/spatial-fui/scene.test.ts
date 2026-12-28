import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { bindings, defaults, filmDocument } from './render'
import { rack, camera, views } from './scene'

const world = rack(
  ['plate', 'ink', 'tag', 'type'].map((id) => ({
    id,
    width: 1,
    height: 1,
    encoding: 'color',
    pixels: new Uint8Array(4),
  })),
)

test('The foil and pouch have distinct, nonplanar geometry with surface coordinates', () => {
  const ids = world.instances.map((i) => i.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const instance of world.instances) {
    assert(world.meshes.some((m) => m.id === instance.mesh))
    assert(world.surfaces.some((m) => m.id === instance.surface))
  }
  for (const id of ['cell', 'foil', 'grey']) {
    const mesh = world.meshes.find((m) => m.id === id)!
    const depth = mesh.positions.filter((_, i) => i % 3 === 2)
    assert(Math.max(...depth) - Math.min(...depth) > 0.1)
    assert.equal(mesh.uvs?.length, depth.length * 2)
    assert(mesh.normals.every(Number.isFinite))
    assert(mesh.indices.every((i) => i < depth.length))
  }
})

test('Orbit preserves distance, zoom changes it and restoring a view is deterministic', () => {
  for (const [index, view] of views.entries()) {
    const distance = (dx: number, zoom: number) =>
      Math.hypot(...camera(index, 0.8, dx, 0.2, zoom).position.map((v, i) => v - view.target[i]))
    assert(Math.abs(distance(0.3, 1) - view.distance) < 1e-6)
    assert(Math.abs(distance(-0.3, 2) * 2 - view.distance) < 1e-6)
    assert.deepEqual(camera(index, 0.8), camera(index, 0.8, 0, 0, 1))
  }
})

for (const language of ['wgsl', 'glsl'] as const)
  test(language + ' renders the same scene at three camera settings', async () => {
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    let shot = 0
    const renderer = createRenderer({ device, modules: bindings({ ...defaults }, () => shot) })
    try {
      const view = await renderer.view({
        document: filmDocument,
        world,
        camera: camera(0, 0.8),
        size: [480, 600],
        id: 'test',
      })
      for (shot = 0; shot < views.length; shot++) {
        await view.update({ camera: camera(shot, 0.8) })
        const offset = device.commands.length
        view.render({ time: 0, delta: 0 })
        const passes = device.commands
          .slice(offset)
          .filter((c) => c.kind === 'raster')
          .map((c) => c.label)
        assert.deepEqual(passes, ['film.draw', 'film.optics'])
      }
    } finally {
      renderer.dispose()
      device.dispose()
    }
  })
