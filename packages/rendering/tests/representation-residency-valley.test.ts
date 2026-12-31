import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '../src/backend'
import { lookAt, type Camera } from '../src/host'
import { EngineFault, observation } from '../src/engine'
import { createBufferResidency } from '../src/representation/residency'
import { valleyInputs } from '../../../examples/rendering/valley/directory'
import { openValley, world } from '../../../examples/rendering/valley/frame'
import { routeAt, valleyPolicy } from '../../../examples/rendering/valley/input'

const { x, y, z, yaw, pitch, fov } = routeAt('A', 0)
const r = Math.PI / 180
const eye: Camera = {
  position: [x, y, z],
  rotation: lookAt([x, y, z], [x + Math.sin(yaw * r), y + Math.tan(pitch * r), z - Math.cos(yaw * r)]),
  near: 0.1,
  fov: fov * r,
}

for (const compute of [true, false])
  test(
    'R3/R13: native Valley A0, full terrain, actual host upload allowance, compute=' + compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const uploadBytes = 16 * 2 ** 20
      const owner = createBufferResidency(device, {
        device: 'valley',
        bytes: 128 * 2 ** 20,
        uploadBytes,
      })
      const grant = observation.authorize({
        id: 'main',
        scope: world.id,
        generation: 1,
        fields: ['mesh', 'brick', 'proxy', 'views', 'height', 'samples'],
        span: [0, 100],
      })
      const inputs = {
        ...valleyInputs('standard', { terrain: 'full' }),
        residency: { owner, grant, at: 0 },
      }
      const scene = await openValley(device, valleyPolicy.sizes[0], inputs, eye)
      try {
        const ledger: number[] = []
        let accepted = false
        for (let i = 1; i <= 8; i++) {
          device.clear()
          try {
            await scene.frame(0)
            accepted = true
          } catch (error) {
            if (!(error instanceof EngineFault) || error.data.context.cause !== 'render.frameDropped')
              throw error
            assert.equal(scene.binding.session.stats().held, 0)
            assert.equal(scene.binding.session.stats().accepted, 0)
            assert.deepEqual(error.data.context.submissions, [])
          }
          const stats = owner.stats()
          const count = device.commands.reduce(
            (sum, c) => sum + (c.kind === 'writeBuffer' || c.kind === 'writeTexture' ? c.bytes : 0),
            0,
          )
          ledger.push(stats.sent)
          assert(stats.sent <= uploadBytes)
          assert.equal(stats.sequence, i)
          // GL storage tables can extend the final partial texel, never shrink it.
          assert(compute ? count === stats.sent : count <= stats.sent)
          assert(count > 0)
          if (accepted) break
          await scene.binding.session.flush()
        }
        assert(accepted)
        assert(ledger.length > 1)
        assert.equal(
          ledger.reduce((a, b) => a + b, 0),
          owner.stats().transferred,
        )
        const report = scene.view.inspect()
        assert.deepEqual(report.renderSize, valleyPolicy.sizes[0])
        assert.equal(report.metrics['render.far.assetBytes'], 0)
        assert.equal(report.metrics['render.far.instanceBytes'], 0)
        assert.equal(report.metrics['render.streaming.upload.bytes'], ledger.at(-1))
        assert.equal(report.far?.bytes.transfer?.sent, ledger.at(-1))
        assert.equal(report.far?.counts.directVisible, null)
        assert.deepEqual(
          new Set(report.far?.selection.draws.map((row) => row.form)),
          new Set(['original', 'voxel', 'proxy', 'impostor', 'ring']),
        )
        assert.equal(scene.table().size, report.metrics['render.far.instances'])
      } finally {
        scene.dispose()
        device.dispose()
      }
    },
  )
