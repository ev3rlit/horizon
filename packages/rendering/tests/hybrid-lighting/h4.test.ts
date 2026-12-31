import assert from 'node:assert/strict'
import test from 'node:test'
import * as room from '../gpu/lighting.world'
import * as lighting from '@everlight/rendering/lighting'
import * as device from '@everlight/rendering/device'
import * as host from '@everlight/rendering/host'
import * as offline from '@everlight/rendering/offline'
import { render } from '@everlight/rendering'

for (const compute of [false, true])
  test('An empty frame is drawable and only completed faces publish. compute=' + compute, async () => {
    const camera = room.sphereCamera
    const src = {
      document: room.lit('unit'),
      world: room.sphereWorld(),
      camera,
      size: [1920, 1080] as const,
    }
    const a = offline.freezeFrame(src, {
      time: 0,
      sky: { horizon: [100, 100, 100], zenith: [150, 150, 150] },
    })
    const d = device.createRecordingDevice({ compute })
    const projector = lighting.projector()
    const renderer = host.createRenderer({ device: d, modules: projector.modules })
    const policy = lighting.progressive()
    const base = projector.project(a, policy)
    try {
      const view = await renderer.view({ id: 'h4', ...base.scene })
      const run = async (i: number) => {
        view.render({ time: i / 60, delta: 1 / 60 })
        await projector.controller.done()
        return view.inspect()
      }
      const first = await run(0)
      assert.deepEqual(first.renderSize, [1920, 1080])
      assert.equal(first.metrics['lighting.admitted'], 0)
      const seen = new Set<string>()
      for (let i = 1; i <= 12; i++) {
        const row = await run(i)
        for (const p of row.passes) if (p.state === 'ran') seen.add(p.pass)
        if (i <= 10) assert.equal(projector.controller.inspect()?.published, 0)
      }
      assert.ok(seen.has('lighting.publish'), JSON.stringify([...seen]))
      assert.equal(projector.controller.inspect()?.published, 1)
      const moved = offline.reframeFrame(a, { camera: { ...camera, iso: 400 }, frame: 1, time: 1 / 60 })
      const second = projector.project(moved, policy)
      assert.equal(second.scene.world, base.scene.world)
      assert.equal(second.scene.document, base.scene.document)
      const zero = render.define('idle', policy, render.override(lighting.refresh({ targetMs: 0 })))
      await view.update({ document: projector.project(moved, zero).scene.document })
      assert.equal((await run(13)).metrics['lighting.admitted'], 0)
      view.dispose()
    } finally {
      projector.dispose()
      renderer.dispose()
      d.dispose()
    }
  })
