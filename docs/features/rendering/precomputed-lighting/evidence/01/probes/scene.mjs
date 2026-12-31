// Provoke one edit on an already warm diagnostic probe. This is not an image-quality test.
import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import * as device from '@everlight/rendering/device'
import * as host from '@everlight/rendering/host'
import * as features from '@everlight/rendering/features'
import * as room from '../../../../../../../packages/rendering/tests/gpu/lighting-room.world.ts'
import * as scan from '../../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as offline from '@everlight/rendering/offline'
import * as native from '../../../../../../../examples/rendering/spatial-scan/native.ts'

const inject = (document) =>
  render.define(
    'augmented',
    document,
    features.imageBasedLighting(),
    features.reflectionProbes({ faces: 1, bounces: 1, irradiance: true }),
  )
const probe = {
  id: 'sample',
  position: room.probeAt,
  minimum: room.least,
  maximum: room.most,
  fade: 0.5,
}
console.log(
  JSON.stringify({
    columns: [
      'stage',
      'newPipelines',
      'sceneBufferWriteBytes',
      'skyCommands',
      'probeFaces',
      'ready',
      'planReused',
    ],
  }),
)
for (const [index, edit] of [
  [0, { gain: 0 }],
  [1, { sunSide: -1 }],
  [2, { seam: 0 }],
]) {
  const shot = index === 0 ? 0 : 1
  const options = { size: native.scanSizes[index], time: 7.68, travel: 0, detail: index === 2 }
  const frame = scan.scanFrame(shot, options)
  const { scene } = await offline.output(frame, offline.realtime())
  const revised = offline.captureFrame(scan.scanFrame(shot, { ...options, ...edit })).scene
  const { world } = scene
  assert.equal(world.probes?.length ?? 0, 0)
  // Preserve unchanged references. Only the changed input is forwarded to the host.
  const change = [
    {
      world: {
        ...world,
        revision: world.revision + 1,
        environment: { ...world.environment, 'survey.gain': revised.world.environment['survey.gain'] },
        probes: [probe],
      },
    },
    { world: { ...world, revision: world.revision + 1, lights: revised.world.lights, probes: [probe] } },
    { document: inject(revised.document) },
  ][index]
  for (const compute of [true, false]) {
    const recorder = device.createRecordingDevice({ compute })
    const renderer = host.createRenderer({
      device: recorder,
      modules: [host.sceneHost(), features.probeHost()],
    })
    try {
      const view = await renderer.view({
        id: 'main',
        ...scene,
        document: inject(scene.document),
        world: { ...world, probes: [probe] },
      })
      const rows = []
      const plan = view.plan
      for (let i = 0; i < 9; i++) {
        if (i === 7) await view.update(change)
        view.render({ time: frame.time, delta: 1 / 60 })
        const report = view.inspect()
        assert.deepEqual(report.renderSize, options.size)
        assert.deepEqual(report.outputSize, options.size)
        const cmds = recorder.commands
        const work = cmds.filter((c) => c.kind === 'raster' || c.kind === 'compute')
        const ambient = work.find((c) => c.label === 'lighting.ambient')
        const bindings = ambient.batches?.[0]?.bindings ?? ambient.bindings
        const ready = bindings.find((b) => b.values?.probes_centers)?.values.probes_centers[3]
        if ([0, 5, 6, 7, 8].includes(i))
          rows.push([
            { 0: 'first', 5: 'SH', 6: 'warm', 7: 'edit', 8: 'next' }[i],
            cmds.filter((c) => c.kind === 'createPipeline').length,
            cmds
              .filter((c) => c.kind === 'writeBuffer' && c.buffer.startsWith('scene.'))
              .reduce((sum, c) => sum + c.bytes, 0),
            work.filter((c) => c.label.startsWith('lighting.sky')).length,
            work.filter((c) => c.label.startsWith('probes.face')).length,
            ready,
            view.plan === plan,
          ])
        recorder.clear()
      }
      console.log(JSON.stringify({ index, edit, compute, rows }))
    } finally {
      renderer.dispose()
      assert.deepEqual(recorder.live, [])
      recorder.dispose()
    }
  }
}
