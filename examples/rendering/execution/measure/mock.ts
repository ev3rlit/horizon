import { createRecordingDevice } from '@everlight/rendering/device'
import { day, frames, scenes, type Scene, type Frame } from './day'
import { describe, record, type Samples } from './stats'
import assert from 'node:assert/strict'

// The recording device also validates commands. This measures host changes against
// each other, not the cost of a graphics driver or its shaders.
export async function mock(name: string, count: number, compute = true) {
  if (!Object.hasOwn(scenes, name) || !Number.isSafeInteger(count) || count < 1)
    throw Error('mock <path> base <count>')
  const samples: Samples = {}
  const runs = []
  const warmup = 1
  let baseline: unknown
  for (let trial = 0; trial < warmup + count; trial++) {
    const device = createRecordingDevice({ compute })
    const scene = await day(device, name as Scene)
    const sequence: Frame[] = []
    try {
      for (let i = 0; i < frames; i++) {
        const { data } = await scene.next(false)
        if (trial >= warmup) record(samples, i ? 'later' : 'first', data.submitMs)
        sequence.push(data)
      }
      const observed = sequence.map(({ seq, tick, revision, position, direction, sky, upload }) => ({
        seq,
        tick,
        revision,
        position,
        direction,
        sky,
        upload,
      }))
      if (!trial) baseline = observed
      else assert.deepEqual(observed, baseline)
      runs.push({ readyMs: scene.readyMs, commands: device.commands.length, sequence })
    } finally {
      scene.close()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  }
  return { kind: 'mock', name, compute, warmup, summary: describe(samples), runs }
}
