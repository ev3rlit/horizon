import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { sampleRaster } from '@everlight/rendering/features'
import { take, type Match } from './battle'
import { valley } from './valley'

export async function sky(match: Match, views: number, compute = true) {
  const device = createRecordingDevice({ compute })
  const { scope, base, list, display, binding, op, failures, close } = await valley(match, device, views)
  const completed: number[] = []
  const trace: number[] = []
  return {
    async draw(seq: number, through: number, time: number, delta: number, reverse = false) {
      assert.deepEqual(failures, [])
      const frame = take(binding.pin())
      const current = match.read()
      assert.equal(frame.tick, current.tick)
      assert.equal(frame.stamp.revision, current.tick + 1)
      assert.deepEqual(frame.values['weather.wind'], [current.state.wind, 0, 0])
      assert.deepEqual(frame.values['weather.drift'], [current.state.drift, 0])
      assert.ok(
        Math.abs(sampleRaster(frame.raster('humidity'), 1, 1) - (scope.id === 'east' ? 0.8 : 0.1)) <
          1e-6,
      )
      if (time > through / 1e6) {
        await list[0].update({
          camera: { position: [time, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
        })
      }
      const request = {
        world: base,
        seq,
        time,
        delta,
        views: reverse ? [...list].reverse() : list,
        committedThrough: through,
        cycleBudget: seq === 0 ? 0 : 1,
      }
      const result = take(await display.render(request))
      assert.equal(result.inputTick, current.tick)
      assert.equal(result.group.views.length, views)
      assert.equal(result.execution.notices.length, 1)
      const count = device.commands.length
      assert.equal(take(await display.render(request)).execution.notices.length, 0)
      assert.equal(device.commands.length, count)
      const decision = result.group.cycles.find((c) => c.id === 'sky.make')!
      assert.notEqual(decision.completed, null)
      completed.push(decision.completed! + 1)
      trace.push(decision.part)
    },
    finish() {
      const evaluations = op.inspect()!.evaluations
      assert.equal(evaluations, match.read().tick + 1)
      close()
      assert.deepEqual(device.live, [])
      return { completed, trace, evaluations }
    },
  }
}
