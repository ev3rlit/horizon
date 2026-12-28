import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { duneHeight, rangeMetres } from './desert'
import { bindings, defaults, type Signal } from './render'
import { scans } from './scans'

const worlds = scans.map((scan) => scan.world(true))

test('Both detailed worlds use finite meshes, unique objects and local procedural materials', () => {
  for (const world of worlds) {
    const finishes = new Set(world.surfaces.map((s) => s.id))
    const meshes = new Set(world.meshes.map((m) => m.id))
    assert.equal(world.textures.length, 0)
    assert.equal(meshes.size, world.meshes.length)
    assert.equal(new Set(world.instances.map((i) => i.id)).size, world.instances.length)
    for (const instance of world.instances) {
      assert(meshes.has(instance.mesh) && finishes.has(instance.surface))
      assert(instance.position.every(Number.isFinite))
    }
    for (const m of world.meshes) {
      assert(m.positions.every(Number.isFinite))
      assert(m.normals.every(Number.isFinite))
      assert(m.indices.every((i) => i * 3 < m.positions.length))
    }
  }
})

test('Sheared plates on both sides have outward normals, an open slit and no detached tips', () => {
  for (const shell of worlds[1].meshes.filter((m) => ['west', 'east'].includes(m.id))) {
    const { positions: p, normals: n, indices: idx, uvs } = shell
    assert(uvs && uvs.includes(1) && uvs.includes(-1))
    assert(idx.length > 1000)
    for (let j = 0; j < p.length; j += 3) {
      assert(Math.abs(p[j]) >= 0.075)
      assert(Math.abs(Math.hypot(n[j], n[j + 1], n[j + 2]) - 1) < 0.0001)
      if (p[j + 1] > 26) assert(p[j + 2] < 0.9)
    }
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3]
      const [x, y, z] = [0, 1, 2].map((k) => p[b + k] - p[a + k])
      const [u, v, w] = [0, 1, 2].map((k) => p[c + k] - p[a + k])
      const facing = (y * w - z * v) * n[a] + (z * u - x * w) * n[a + 1] + (x * v - y * u) * n[a + 2]
      assert(facing > 0, shell.id + ' triangle ' + i / 3)
    }
  }
  const slit = worlds[1].meshes.find((m) => m.id === 'arcLamp')!
  assert(slit.positions.every((v, i) => i % 3 !== 0 || Math.abs(v) < 0.075))
})

test('Rulers stay grounded on the more detailed sand and retain the scan timing', () => {
  const marks = worlds[1].instances.filter((i) => i.mesh === 'scale')
  assert.equal(marks.length, 3)
  for (const mark of marks) {
    const [x, y, z] = mark.position
    assert.equal(y, duneHeight(x, z) - 0.075)
    assert.equal(
      worlds[1].surfaces.find((s) => s.id === mark.surface)!.extra![1],
      Math.hypot(x, z) / rangeMetres,
    )
  }
})

for (const language of ['wgsl', 'glsl'] as const) {
  test(language + ' composes the film passes before display and switches back to live', async () => {
    const signal: Signal = { ...defaults }
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    const renderer = createRenderer({ device, modules: bindings(signal) })
    function content(shot: number, film: boolean) {
      const s = scans[shot]
      return {
        world: film ? worlds[shot] : s.world(),
        camera: s.camera(1),
        document: film ? s.film : s.document,
      }
    }
    try {
      const view = await renderer.view({ id: 'film', size: [480, 480], ...content(0, false) })
      for (const shot of [0, 1]) {
        await view.update(content(shot, true))
        for (const sample of [0, 1, 2, 0]) {
          const start = device.commands.length
          signal.sample = sample
          view.render({ time: 7.68, delta: 0, cut: sample === 0 })
          const passes = device.commands
            .slice(start)
            .filter((c) => c.kind === 'raster')
            .map((c) => c.label)
          assert.deepEqual(passes.slice(0, 4), [
            'survey.casters',
            'scan.geometry',
            'survey.integrate',
            'survey.resolve',
          ])
          assert.deepEqual(passes.slice(-3), ['bloom.apply', 'lensEffects', 'toneMapping'])
        }
      }
      await view.update(content(1, false))
      const start = device.commands.length
      view.render({ time: 7.68, delta: 0 })
      assert.deepEqual(
        device.commands
          .slice(start)
          .filter((c) => c.kind === 'raster')
          .map((c) => c.label),
        ['scan.geometry', 'scan.highlights', 'scan.lens'],
      )
    } finally {
      renderer.dispose()
      device.dispose()
    }
  })
}
