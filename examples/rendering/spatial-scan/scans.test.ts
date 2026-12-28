import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { defaults, bindings } from './render'
import { sandHeight, rangeMetres } from './desert'
import { scans } from './scans'

const worlds = scans.map((s) => s.world())

for (const world of worlds)
  test(
    world.id + ' uses finite world geometry and resolves its materials without reference images',
    () => {
      const materials = new Set(world.surfaces.map((s) => s.id))
      const meshes = new Set(world.meshes.map((m) => m.id))
      assert.equal(world.textures.length, 0)
      assert.equal(new Set(world.instances.map((i) => i.id)).size, world.instances.length)
      for (const i of world.instances) {
        assert(meshes.has(i.mesh))
        assert(materials.has(i.surface))
        assert(i.position.every(Number.isFinite))
      }
      for (const mesh of world.meshes) {
        assert(mesh.normals.every(Number.isFinite))
        assert(mesh.positions.every(Number.isFinite))
        assert(mesh.indices.every((i) => i * 3 < mesh.positions.length))
      }
    },
  )

test('The inspection bridge is in front of the suspended emitter and the signal strands behind it', () => {
  const [structure] = worlds
  const bridge = structure.instances.find((i) => i.surface === 'deck')!
  const emitter = structure.instances.find((i) => i.surface === 'filament')!
  const lines = structure.instances.filter((i) => i.surface === 'beam')
  assert(lines.length > 0 && lines.every((i) => i.position[2] < emitter.position[2]))
  assert(bridge.position[2] > emitter.position[2])
  const camera = scans[0].camera(2 / 3)
  assert(camera.position[1] < bridge.position[1])
  assert(scans[0].camera(2 / 3, 0, 0, 1, 1).position[1] > camera.position[1])
})

test('Survey marks start on the sand and activate at their individual ground distances', () => {
  const desert = worlds[1]
  const marks = desert.instances.filter((i) => i.mesh === 'scale')
  assert.equal(marks.length, 3)
  for (const mark of marks) {
    const [x, y, z] = mark.position
    const activation = desert.surfaces.find((s) => s.id === mark.surface)!.extra![1]
    assert(Math.abs(y - sandHeight(x, z)) < 0.1)
    assert.equal(activation, Math.hypot(x, z) / rangeMetres)
    assert(activation > 0 && activation < defaults.phase)
  }
  const start = scans[1].camera(2.39).position[2]
  assert(start < rangeMetres && start > defaults.phase * rangeMetres)
  assert(scans[1].camera(2.39, 0, 0, 1, 1).position[2] < start)
})

for (const language of ['wgsl', 'glsl'] as const)
  test(language + ' switches both worlds and documents in a single live view', async () => {
    const signal = { ...defaults }
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    const renderer = createRenderer({ device, modules: bindings(signal) })
    const frame = (shot: number) => ({
      camera: scans[shot].camera(shot ? 2.39 : 2 / 3),
      document: scans[shot].document,
      world: worlds[shot],
    })
    try {
      const view = await renderer.view({ id: 'scan', size: [640, 480], ...frame(0) })
      for (const shot of [0, 1, 0]) {
        await view.update(frame(shot))
        for (const phase of [0.1, 0.64, 0.94]) {
          signal.phase = phase
          const start = device.commands.length
          view.render({ time: phase * scans[shot].duration, delta: 0 })
          const passes = device.commands
            .slice(start)
            .filter((c) => c.kind === 'raster')
            .map((c) => c.label)
          assert.deepEqual(passes, ['scan.geometry', 'scan.highlights', 'scan.lens'])
        }
      }
    } finally {
      renderer.dispose()
      device.dispose()
    }
  })
