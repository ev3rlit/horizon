import test from 'node:test'
import assert from 'node:assert/strict'
import { runnerImport } from 'vite'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import config from './vite.config.ts'
import { sampleTraveller } from './traveller'
import { figureInputs } from './outfit'
import { duration } from './sequence'
import { arrive, atRest, tick } from './walk'
import { interact, parked, startJourney, travel } from './vehicle'

// Load the actual scene through Vite so the test uses the same WGSL sources as the player.
const { module: scene } = await runnerImport<typeof import('./scene')>('./scene.ts', {
  configFile: false,
  resolve: config.resolve,
})
for (const compute of [true, false]) {
  test('record the score and seek through the ' + (compute ? 'WGSL' : 'GLSL') + ' plan', async () => {
    const device = createRecordingDevice({ compute })
    const film = scene.production()
    const renderer = createRenderer({ device, modules: [film.module] })
    try {
      const view = await renderer.view({
        id: 'intro',
        document: scene.plan,
        world: scene.world,
        camera: film.lens(96),
        size: [1392, 600],
      })
      const times = [96, ...Array.from({ length: duration * 24 + 1 }, (_, i) => i / 24), 0, 85, 64.5]
      let last = -1
      for (const time of times) {
        device.clear()
        const shot = await film.drawAt(view, last, time)
        assert.equal(shot.time, time)
        assert.ok(shot.camera.position.every(Number.isFinite))
        assert.equal(shot.cut ? 0 : time - last, shot.delta)
        const steps = device.commands.filter((c) => c.kind === 'compute' || c.kind === 'raster')
        assert.equal(steps.length, last < 0 ? 7 : 5, 'unexpected pass count at ' + time)
        assert.equal(device.commands.filter((c) => c.kind === 'present').length, 1)
        assert.equal(device.commands.filter((c) => c.kind === 'submit').length, 1)
        last = time
      }
      assert.equal(view.inspect().execution.submitted, times.length)
      // Exercise the actual uniform blocks on the same view after the handoff,
      // including a rewind back to the original stationary traveller.
      const walker = arrive()
      const flat = () => 8
      film.survey(flat)
      for (let step = 0; step < 90; step++) tick(walker, { ...atRest, forward: 1 }, 1 / 60, flat)
      assert.ok(walker.step > 0)
      const rider = startJourney(flat)
      const seen = new Set<string>()
      function* crossing() {
        yield walker
        yield rider
        interact(rider, flat)
        for (let i = 0; i < 90; i++) {
          if (i === 52) interact(rider, flat)
          travel(rider, { ...atRest, forward: i < 52 ? 1 : 0 }, 0.1, flat)
          yield rider
        }
        yield undefined
      }
      for (const actor of crossing()) {
        device.clear()
        await film.drawAt(view, last, actor?.time ?? 96, actor)
        last = actor?.time ?? 96
        const draws = device.commands.filter((c) => c.kind === 'compute' || c.kind === 'raster')
        assert.equal(draws.length, 5)
        // The original vertex and index buffers survive every mode change.
        assert.equal(
          device.commands.some((c) => c.kind === 'createBuffer' || c.kind === 'writeBuffer'),
          false,
        )
        const bindings = draws.flatMap((d) =>
          d.kind === 'compute' ? d.bindings : d.batches.flatMap((b) => b.bindings),
        )
        const block = bindings.flatMap((b) =>
          b.kind === 'uniform' && b.values?.trail ? [b.values] : [],
        )[0]
        assert.ok(block)
        const pose = actor ?? arrive()
        const palettes = bindings.flatMap((b) =>
          b.kind === 'uniform' && b.values?.joints ? [b.values.joints] : [],
        )
        assert.equal(palettes.length, 2)
        assert.ok(palettes[0].every(Number.isFinite))
        assert.deepEqual(palettes[0], palettes[1])
        const bike = actor === rider ? rider.bike : parked(flat)
        const sample = sampleTraveller(pose, bike, flat, last)
        const fitted = figureInputs(sample, {
          ...bike,
          speed: Math.abs(bike.speed),
          walk: pose.gaitSpeed ?? pose.speed,
          time: last,
        })
        assert.deepEqual(palettes[0], fitted.joints.map(Math.fround))
        assert.deepEqual(block.leftSole, fitted.left.map(Math.fround))
        assert.equal(block.motion[3], pose.step)
        assert.deepEqual(block.trail, pose.trail.map(Math.fround))
        const shutter = bindings.flatMap((b) =>
          b.kind === 'uniform' && b.values?.travel ? [b.values.travel] : [],
        )[0]
        assert.ok(shutter)
        if (actor === rider) {
          const b = rider.bike
          seen.add(b.mode)
          assert.deepEqual(block.bikePose, [b.x, b.y, b.z, b.yaw].map(Math.fround))
          assert.deepEqual(block.ride, [b.seat, b.side, Math.abs(b.speed), b.pitch].map(Math.fround))
          const d = b.speed * 0.012
          assert.deepEqual(
            shutter,
            [Math.sin(b.yaw) * d, b.pitch * d, -Math.cos(b.yaw) * d].map(Math.fround),
          )
        } else {
          assert.equal(block.ride[0], 0)
          assert.ok(shutter.every((n: number) => n === 0))
        }
        assert.equal(
          device.commands.some((c) => c.kind === 'createPipeline' || c.kind === 'createTexture'),
          false,
        )
      }
      assert.deepEqual([...seen], ['foot', 'approach', 'mount', 'ride', 'brake', 'dismount'])
      assert.equal(rider.bike.mode, 'foot')
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
}
