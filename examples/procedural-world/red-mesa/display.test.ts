import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRaster } from '@everlight/rendering/features'
import { worldHost } from '@everlight/procedural-world/host'
import { sky, sunlight, modules } from './sky'
for (const compute of [true, false])
  test('ground and displayed selection use the same publication, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    const commit = {
      scope: { id: 'drive', generation: 1 },
      at: 0,
      tick: 0,
      state: {},
      outputs: [],
      stopped: false,
    }
    const host = worldHost(device, sky, modules(), commit, () => [4, 0, 1])
    try {
      const target = {
        world: {
          id: 'road',
          revision: 1,
          meshes: [],
          instances: [],
          textures: [],
          surfaces: [],
          environment: { 'weather.cloudCoverage': 0.39 },
          lights: [sunlight(false)],
        },
        camera: { position: [0, 1, 0], rotation: [0, 0, 0, 1], near: 0.08, fov: 0.75 },
        size: [384, 216],
        publication: 1,
        commit,
        grids: {
          bed: createRaster({ origin: [-4096, -4096], columns: 2049, rows: 2049, spacing: 4 }),
          detail: createRaster({ origin: [-15, -15], columns: 241, rows: 241, spacing: 0.125 }),
        },
      } as const
      assert.equal((await host.draw(target, true))?.tick, 0)
      const next = { ...target, commit: { ...commit, at: 8333, tick: 1 }, publication: 2 }
      assert.equal(await host.draw(next, false, () => false), undefined)
      assert.equal(host.seen()?.publication, 1)
      assert.equal((await host.draw(next))?.publication, 2)
      await assert.rejects(() => host.draw(target))
      assert.equal(host.seen()?.tick, 1)
    } finally {
      host.dispose()
      host.dispose()
      assert.equal(device.live.length, 0)
      device.dispose()
    }
  })
