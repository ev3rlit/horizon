import { test } from 'node:test'
import assert from 'node:assert/strict'
import { camera, setup, world } from '../../packages/rendering/tests/host-kit'
import { sceneHost } from '../../packages/rendering/src/host'
import { createScenePack, type ScenePack } from '../../packages/rendering/src/scene/pack'
import { cinematicOutput } from '../../packages/rendering/src/integration/cinematic'
import { presentation, type Frame } from '../../packages/engine/src/cinematic/render.js'
import { get, plan, settings, request } from './fixture.js'
import { toRenderCamera } from '../../packages/engine/src/camera/index.js'

test('P0-D and P1-A/B · accepted renderer receipts for continuous, seek, cut, and handoff', async () => {
  const { view, renderer, device } = setup()
  const level = world()
  async function lane(use: 'play' | 'preview', id: string) {
    const v = await view({ id, world: level })
    const opts = settings(v.id, use)
    const port = cinematicOutput<Frame>(v, opts.scope, (f) => ({
      camera: toRenderCamera(f.pose),
      world: level,
      producerUs: Math.round((f.candidate.observation.at * 1e6) / 60),
    }))
    const session = get(presentation(plan, opts, port))
    let seq = 0
    return {
      async show(frame: number, seek = false) {
        const q = {
          ...request(frame, ++seq, use === 'play' ? 'live' : 'take', seek ? 'seek' : 'advance'),
          aspect: 2,
        }
        const result = get(await session.present(q))
        assert.equal(result.receipt.sequence, seq)
        assert.equal(result.receipt.view, id)
        assert.equal(result.receipt.submission, result.trace.submission)
        assert.equal(get(await session.present(q)), result)
        return result
      },
      dispose() {
        session.dispose()
        port.dispose()
        v.dispose()
      },
    }
  }
  try {
    const main = await lane('play', 'main')
    const edit = await lane('preview', 'edit')
    for (const f of [
      0, 239, 240, 575, 576, 1079, 1080, 1081, 1344, 1799, 1800, 2112, 2591, 2592, 2593, 2879, 2880,
    ]) {
      const result = await main.show(f)
      assert.equal(result.receipt.cut, [0, 240, 1080, 1800].includes(f))
      if (f === 1080) {
        for (const n of [2591, 2592, 2591, 2592, 2591]) {
          const inspected = await edit.show(n, true)
          assert.equal(inspected.receipt.cut, true)
          assert.equal(inspected.receipt.delta, 0)
        }
        edit.dispose()
      }
    }
    assert.ok(device.commands.length > 0)
    main.dispose()
  } finally {
    renderer.dispose()
    device.dispose()
  }
})
test('P0-D · an independently scrubbed preview cannot supply the previous transform of a live view', async () => {
  // Both timelines intentionally extract the same logical world. Its moving box travels
  // one millimetre per producer tick. The camera and every other field stay fixed.
  const base = world('row')
  const at = (tick: number) => ({
    ...base,
    revision: tick + 1,
    instances: [{ ...base.instances[0], position: [tick / 1000, 0, 0] as const }],
  })
  const transforms = (pack: ScenePack) => {
    const slot = pack.slotOf('a')!
    const rows = pack.table('instances')
    return { current: rows.read(slot, 'position')[0], previous: rows.read(slot, 'previousPosition')[0] }
  }
  // Control for the unscoped path. The same pack has one mutable transform history,
  // even though the view objects and their local frame counters are independent.
  const shared = createScenePack()
  const live = {},
    guest = {}
  shared.sync(at(2697), live, 0)
  shared.sync(at(6477), guest, 0)
  shared.sync(at(2700), live, 1)
  shared.sync(at(6480), guest, 1)
  shared.sync(at(6482), guest, 2)
  shared.sync(at(2702), live, 2)
  assert.deepEqual(transforms(shared), { current: Math.fround(2.702), previous: Math.fround(6.482) })

  async function render(paired: boolean) {
    const scene = sceneHost()
    const history: { current: number; previous: number; valid: boolean }[] = []
    const { view, renderer, device } = setup({
      modules: [
        {
          ...scene,
          operations: {
            ...scene.operations,
            'scene.upload'(context) {
              scene.operations!['scene.upload'](context)
              const pack = context.state('world', createScenePack)
              history.push({ ...transforms(pack), valid: context.historyValid })
            },
          },
        },
      ],
    })
    async function lane(id: string) {
      const v = await view({ id, world: base })
      const port = cinematicOutput(v, { id: 'take', generation: 1 }, (sample) => {
        const tick = sample.candidate.observation.at
        return { camera, world: at(tick), producerUs: Math.round((tick * 1e6) / 60) }
      })
      let seq = 0
      return {
        async show(frame: number, cut: boolean) {
          const tick = Math.floor((frame * 60) / 24)
          const receipt = get(
            await port.submit({
              time: frame / 24,
              scale: [1, 1],
              history: { cut, delta: cut ? 0 : 1 / 24, storage: cut ? 'reset' : 'keep' },
              candidate: {
                trace: { view: id, seq: ++seq, inputDigest: String(frame) },
                observation: {
                  scope: 'testWorld',
                  generation: 3,
                  revision: 7,
                  at: tick,
                  valid: () => true,
                },
              },
            }),
          )
          assert.equal(receipt.view, id)
        },
        dispose() {
          port.dispose()
          v.dispose()
        },
      }
    }
    try {
      const main = await lane('live')
      const edit = paired ? await lane('preview') : undefined
      await main.show(1079, true)
      await edit?.show(2591, true)
      await main.show(1080, true)
      await edit?.show(2592, true)
      await edit?.show(2593, false)
      edit?.dispose()
      await main.show(1081, false)
      main.dispose()
      assert.equal(history.length, paired ? 6 : 3)
      return history.at(-1)
    } finally {
      renderer.dispose()
      device.dispose()
    }
  }
  const solo = await render(false)
  assert.deepEqual(solo, { current: Math.fround(2.702), previous: Math.fround(2.7), valid: true })
  assert.deepEqual(await render(true), solo)
})
