import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/backend'
import { EngineFault, ok, type Result } from '../src/engine'
import * as f from '../src/features'
import {
  boxMesh,
  createRenderer,
  createTemporalView,
  sceneData,
  sceneHost,
  temporalGroup,
  type RenderWorld,
} from '../src/host'
import { render } from '../src/index'
import {
  createWorldBinding,
  frameEvidence,
  openPresentation,
  presentationSamples,
  type DisplayGroupReport,
} from '../src/integration'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const world: RenderWorld = {
  id: 'still',
  revision: 1,
  environment: {},
  textures: [],
  meshes: [boxMesh('box')],
  surfaces: [{ id: 'object', program: 'stone' }],
  instances: [{ id: 'box', mesh: 'box', surface: 'object', position: [0, 0, 0] }],
  lights: [],
}
const document = render.define(
  'still',
  sceneData({ textureSize: 4 }),
  f.frame(),
  f.environmentSlots(),
  f.surfaces(),
  f.standardMaterial('stone'),
  f.lightingSlots(),
  f.surfaceShading(),
  f.deferredLighting(),
  f.geometry({ occlusion: false }),
  f.temporalResolve(),
  f.simpleToneMap(),
  f.present(),
)

for (const compute of [true, false]) {
  test(`a paused view must reject an earlier receipt at the same instant, compute=${compute}`, async () => {
    const scope = { id: 'world', generation: 1 }
    const binding = take(
      createWorldBinding({
        scope,
        clock: 'simulation',
        bindings: [],
        ports: { inputs: {}, outputs: {} },
        provider: { read: () => ok({}), dispose() {} },
      }),
    )
    take(binding.publish({ scope, tick: 1, at: 0, outputs: [], state: {}, stopped: false }))
    const display = take(openPresentation({ id: 'display', generation: 1 }, binding))
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: [sceneHost()] })
    const views = await Promise.all(
      ['near', 'far'].map((id) =>
        renderer.view({
          id,
          document,
          world,
          size: [31, 17],
          camera: { position: [0, 0, 3], rotation: [0, 0, 0, 1], near: 0.04, fov: 1 },
        }),
      ),
    )
    const controls = views.map((v) => createTemporalView(v, { deviceGeneration: 1, targetMs: 10 }))
    let previous: DisplayGroupReport | undefined
    try {
      for (const seq of [1, 2, 3]) {
        const prepared = await Promise.all(
          controls.map((c) => c.prepare({ seq, time: 1, continuity: 'continuous' })),
        )
        const request = { ...temporalGroup(prepared), views, world, committedThrough: 0 }
        const shown = take(await display.render(request))
        const { group } = shown
        if (seq === 3) {
          // Both requests have zero elapsed time, no cut and the same scale and owner.
          const prior = previous!.submissions.find((s) => s.owner === 'far')!
          const mixed = {
            ...group,
            submissions: group.submissions.map((s) => (s.owner === 'far' ? prior : s)),
          }
          assert.notEqual(group.submissions.find((s) => s.owner === 'far')!.submission, prior.submission)
          const mismatch = (error: unknown) =>
            error instanceof EngineFault && error.data.code === 'render.frameIdentity'
          assert.throws(() => controls[1].accept(mixed), mismatch)
          assert.throws(() => frameEvidence(mixed, views[0].plan), mismatch)
          assert.throws(() => presentationSamples({ ...shown, group: mixed }, prepared), mismatch)
          assert.equal(controls[1].inspect().lastSeq, 2)
          assert.equal(take(await display.render(request)).group, group)
        }
        for (const c of controls) {
          const ticket = c.accept(group)
          assert.equal(c.accept(group), ticket)
          assert.equal(c.observe(ticket, 11).next.high, seq)
          assert.equal(c.observe(ticket, 11).reason, 'stale')
        }
        assert.deepEqual(
          presentationSamples(shown, prepared).map((s) => s.seq),
          [seq, seq],
        )
        const evidence = frameEvidence(JSON.parse(JSON.stringify(group)), views[0].plan)
        assert.deepEqual([...new Set(evidence.map((item) => item.sequence))], [seq])
        previous = group
      }
    } finally {
      display.dispose()
      controls.forEach((c) => c.dispose())
      renderer.dispose()
      binding.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
}
