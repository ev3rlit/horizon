/** Independent test output that reads a sealed actor pose and records accepted renderer receipts. */
import assert from 'node:assert/strict'
import { setup, world } from '../../packages/rendering/tests/host-kit'
import { cinematicOutput } from '../../packages/rendering/src/integration/cinematic'
import { get, plan, request, settings } from './fixture.js'
import { presentation, type Frame } from '../../packages/engine/src/cinematic/render.js'
import { toRenderCamera } from '../../packages/engine/src/camera/index.js'
export async function display() {
  const { view, renderer, device } = setup()
  const level = world(),
    v = await view({ world: level, id: 'hosted' })
  const config = settings(v.id, 'play')
  const output = cinematicOutput<Frame>(v, config.scope, (f) => ({
    world: level,
    camera: toRenderCamera(f.pose),
    producerUs: Math.round((f.candidate.trace.tick * 1e6) / 60),
  }))
  const player = get(presentation(plan, config, output))
  const submissions: unknown[] = []
  let frame = 0
  return {
    async tick(at: number, actor: number) {
      if (at !== Math.floor((frame * 60) / 24) || frame > 2880) return
      const q = request(frame, frame + 1, 'live'),
        o = q.observation
      const marker = [actor, 1, 0]
      const result = get(
        await player.present({
          ...q,
          aspect: 2,
          observation: {
            ...o,
            values: { ...o.values, actor: { marker, hand: marker, shoulder: marker } },
          },
        }),
      )
      assert.equal(result.trace.tick, at)
      assert.equal(result.receipt.cut, frame === 0 || [240, 1080, 1800].includes(frame))
      submissions.push([at, frame, result.receipt.cut, result.receipt.submission, result.pose])
      frame++
    },
    close() {
      player.dispose()
      output.dispose()
      v.dispose()
      renderer.dispose()
      device.dispose()
      return submissions
    },
  }
}
