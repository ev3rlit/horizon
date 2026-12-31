import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '../src/backend'
import { createBufferResidency } from '../src/representation/residency'
import { far } from '../src/features'
import { EngineFault, observation } from '../src/engine'
import {
  createRenderer,
  bindFarScene,
  withFarScene,
  farSpace,
  boxMesh,
  packFarAsset,
  type FarSceneInputs,
} from '../src/host'
import lit from './gpu/geometry-lit.scene'
import { camera } from './host-kit'

const world = { ...lit.world, instances: lit.world.instances.slice(0, 2) }
const source = { key: 'rocks', revision: 1, manifest: 'rocks.1' }
const group = {
  id: 'ridge',
  source: 'rocks',
  coverage: 'solid',
  appearance: 'stone',
  errorPx: 0.75,
  maxCoverDelta: 0.02,
  maxLightDelta: 0.03,
  proxy: true,
  protect: 'none',
} as const
const size = [96, 48] as const
for (const compute of [true, false])
  test(
    'R3: initial mesh and BRK1 upload span whole boundaries; no partial draw or replay, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const uploadBytes = 256 * 1024
      const owner = createBufferResidency(device, { device: 'rock', bytes: 2 ** 20, uploadBytes })
      const reader = observation.authorize({
        id: 'main',
        scope: world.id,
        generation: 1,
        fields: ['mesh', 'brick'],
        span: [0, 100],
      })
      const mesh = boxMesh('ledge')
      const bricks = Array.from({ length: 6 }, (_, n) => farSpace.bakeBrick(boxMesh('rock' + n), 16))
      const roots = (['original', 'voxel'] as const).map((form) => ({
        id: form,
        count: form === 'original' ? 1 : bricks.length,
        center: [0, 0, 0] as const,
        radius: 1,
        candidates: [{ form, pages: [], errorM: 0, areaDelta: 0, lightDelta: 0 }],
      }))
      const scene: FarSceneInputs = {
        features: [
          far.frame({
            cellM: 128,
            maxLeaf: 512,
            history: 'off',
            transition: 'step',
            frames: 0,
            samples: 'field',
          }),
          far.sampling({
            id: 'field',
            seed: 32,
            spatial: 'blue',
            temporal: 'fixed',
            sequence: 'rank.v1',
          }),
          far.coverage({ id: 'solid', mode: 'opaque' }),
          far.appearance({
            id: 'stone',
            material: 'standard',
            normals: 'length',
            micro: 'normal',
            samples: 'field',
            lighting: 'all',
            glints: false,
          }),
          far.group(group),
          far.voxel({ id: 'rocks', group: 'ridge', brick: 16, directions: 64 }),
        ],
        directories: [{ owner: group.id, source, policy: group, pages: new Map(), roots }],
        payload: (draw) =>
          (draw.form === 'voxel' ? bricks : [mesh]).map((asset, i) => ({
            asset,
            key: String(i),
            position: [0, 0, 0],
            color: [1, 1, 1],
          })),
        residency: { owner, grant: reader, at: 0 },
      }
      const document = withFarScene(lit.document, scene)
      const binding = bindFarScene(device, document, scene)
      const renderer = createRenderer({ device, modules: [...lit.modules, binding.module] })
      const expected = [mesh, ...bricks].reduce((n, item) => n + packFarAsset(item).words.byteLength, 0)
      assert(expected > uploadBytes)
      try {
        const view = await renderer.view({ id: 'primary', world, camera, size, document })
        const auxiliary = await renderer.view({ id: 'auxiliary', world, camera, size, document })
        let accepted = false,
          prefill = 0
        const render = () => binding.render([view, auxiliary], world, 0, 0, true, [camera, camera], size)
        for (let i = 1; i < 16; i++) {
          device.clear()
          let pending = false
          try {
            render()
            accepted = true
          } catch (error) {
            if (!(error instanceof EngineFault) || error.data.context.cause !== 'render.frameDropped')
              throw error
            assert.deepEqual(error.data.context.submissions, [])
            assert.equal(error.data.context.nextBoundary, true)
            pending = true
          }
          const stats = owner.stats()
          assert.equal(stats.sequence, i)
          assert(stats.sent <= uploadBytes)
          assert.equal(stats.direct, stats.sent)
          if (!pending) break
          assert.equal(binding.session.previous('primary'), null)
          assert.equal(binding.session.stats().accepted, 0)
          for (const c of device.commands) {
            if (c.kind === 'writeBuffer' && c.buffer.includes('far.assets')) prefill += c.bytes
          }
          await device.idle()
          await binding.session.flush()
        }
        assert(accepted)
        assert.equal(prefill, expected * 2)
        const report = view.inspect()
        assert.equal(report.metrics['render.far.instances'], 7)
        assert.equal(report.metrics['render.far.assetBytes'], 0)
        assert.equal(report.metrics['render.far.instanceBytes'], 0)
        assert.equal(auxiliary.inspect().far?.bytes.transfer?.sent, owner.stats().sent)
        assert(owner.stats().sent >= report.metrics['render.far.bytes'])
        render()
        assert.equal(view.inspect().metrics['render.far.assetBytes'], 0)
        reader.revoke()
        assert.throws(render)
        await binding.session.complete()
        assert.equal(binding.session.stats().held, 0)
      } finally {
        binding.dispose()
        renderer.dispose()
        device.dispose()
      }
    },
  )
