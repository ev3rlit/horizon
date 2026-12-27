import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { sourceFor } from '../builds'
import { approach } from './approach'
import { timedFrame, timedSequence } from './elapsed'
import { sky } from './sky'
import { survey } from './survey'

const costs: number[] = []
const timer = {
  reset() {},
  async finish(ms: number) {
    costs.push(ms)
    return { gpu: null, missing: 'unsupported' as const, passes: [], submissions: [1], upload: 0 }
  },
}

test('the encoder timer excludes setup and inspection and restores the device on failure', async () => {
  const device = createRecordingDevice()
  const original = { begin: device.begin, idle: device.idle }
  try {
    let time = 0
    const result = await timedFrame(
      device,
      timer,
      async () => {
        time += 100
        device.begin(0).submit()
        time += 5
        await device.idle()
        time += 250
        return 17
      },
      () => time,
    )
    assert.deepEqual([result.result, result.submitMs, result.idleMs, costs.at(-1)], [17, 5, 5, 5])
    for (const job of [
      async () => {
        throw Error('device')
      },
      async () => {
        device.begin(1)
      },
      async () => {
        device.begin(2)
        device.begin(3)
      },
      async () => {
        device.begin(4)
        await device.idle()
        await device.idle()
      },
    ]) {
      await assert.rejects(timedFrame(device, timer, job))
      assert.equal(device.begin, original.begin)
      assert.equal(device.idle, original.idle)
    }
  } finally {
    device.dispose()
  }
})

test('a separate timing page requires a pinned, small validation build', () => {
  const ref = 'a'.repeat(40)
  assert.throws(() => sourceFor('baseline', 180, undefined, ref))
  assert.throws(() => sourceFor('baseline', 720, ref, ref))
  assert.throws(() => sourceFor('baseline', 180, ref, 'HEAD'))
})

for (const compute of [true, false]) {
  test('the timed view has one encoder and no readback, compute=' + compute, async () => {
    const d = createRecordingDevice({ compute })
    try {
      const floor = await approach(d, 'reprojected')
      let tick = 0
      try {
        for (let i = 0; i < 168; i++) {
          const { result, idleMs } = await timedFrame(
            d,
            timer,
            () => floor.frame(i),
            () => ++tick,
          )
          assert.equal(result.seq, i)
          assert.equal(idleMs, 2)
          assert.equal(result.rgb, '')
          assert.deepEqual(result.captures, {})
          assert.equal(result.reads.length, 4)
          d.clear()
        }
      } finally {
        floor.close()
      }
      assert.equal(d.live.length, 0)
    } finally {
      d.dispose()
    }
  })
}

for (const compute of [true, false]) {
  for (const scene of ['sky', 'stones']) {
    test('unread ' + scene + ' submits only the measured frame(s), compute=' + compute, async () => {
      const d = createRecordingDevice({ compute })
      const count = scene === 'sky' ? 1 : 2
      try {
        const view = scene === 'sky' ? await sky(d) : await survey(d, 'stones')
        let tick = 0
        try {
          for (let seq = 0; seq < (scene === 'sky' ? 54 : 5); seq++) {
            const before = costs.length
            const { result, intervals } = await timedSequence(
              d,
              timer,
              count,
              async () => view.frame(seq),
              () => ++tick,
            )
            assert.equal(intervals.length, count)
            assert.equal(costs.length - before, count)
            assert(intervals.every((t) => t.submitMs === 1 && t.idleMs === 2))
            assert.equal(result.seq, seq)
            assert.deepEqual(result.captures, {})
            if ('rgb' in result) assert.equal(result.rgb, '')
            d.clear()
          }
        } finally {
          view.close()
        }
        assert.equal(d.live.length, 0)
      } finally {
        d.dispose()
      }
    })
  }
}

test('reject missing or surplus intervals without keeping the device hooked', async () => {
  const d = createRecordingDevice()
  const { begin, idle } = d
  let t = 0
  try {
    const draw = async () => {
      d.begin(1).submit()
      await d.idle()
    }
    for (const count of [0, 2, 1]) {
      await assert.rejects(
        timedSequence(
          d,
          timer,
          count,
          async () => {
            await draw()
            if (count === 1) await draw()
          },
          () => ++t,
        ),
        /positive submission|Incomplete encoder|Unexpected encoder/,
      )
      assert.equal(d.begin, begin)
      assert.equal(d.idle, idle)
    }
  } finally {
    d.dispose()
  }
})
