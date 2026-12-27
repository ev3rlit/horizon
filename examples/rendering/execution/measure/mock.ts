import { randomUUID } from 'node:crypto'
import { tape } from '../battle'
import { counts, timingBook } from './timing'
import { createRecordingDevice } from '@everlight/rendering/device'
import { day, frames, scenes, type Scene, type Frame } from './day'
import { describe, record, type Samples } from './stats'
import assert from 'node:assert/strict'

// The recording device also validates commands. This measures host changes against
// each other, not the cost of a graphics driver or its shaders.
export async function mock(name: string, count: number, compute = true) {
  if (!Object.hasOwn(scenes, name) || !Number.isSafeInteger(count) || count < 1)
    throw Error('mock <path> base <count>')
  const run = randomUUID()
  const config = scenes[name as Scene]
  const samples: Samples = {}
  const runs = []
  const warmup = 1
  let baseline: unknown
  for (let trial = 0; trial < warmup + count; trial++) {
    const device = createRecordingDevice({ compute })
    const book = timingBook({ run, session: 'record', generation: trial + 1 }, false)
    const scene = await day(device, name as Scene, false, book)
    const sequence: Frame[] = []
    try {
      for (let i = 0; i < frames; i++) {
        const { data } = await scene.next(false)
        assert.deepEqual(data.renderSize, [config.width, config.height])
        assert.deepEqual(data.outputSize, [config.width, config.height])
        assert.equal(data.missing, data.submissions.length > 1 ? 'multiple' : 'unsupported')
        assert.ok(
          data.individual.every((row) => row.gpu === null && row.missing === 'unsupported' && row.view),
        )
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
      book.finish('expired')
      scene.close()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  }
  const measured = runs.slice(warmup)
  const first = counts(measured.map((r) => r.sequence[0]))
  const later = counts(measured.flatMap((r) => r.sequence.slice(1)))
  return {
    kind: 'mock',
    name,
    config,
    tape,
    compute,
    warmup,
    summary: describe(samples),
    first,
    later,
    runs,
  }
}
