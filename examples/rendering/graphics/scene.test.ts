import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { field, joint } from '../execution/measure/probes'
import { cells } from '../execution/measure/cells'
import { day } from '../execution/measure/day'
import { driving } from './scene'
import { eyeZ, route, modes, heights, settings } from './route'
import { cadence, evidence, type Evidence } from './evidence'

test('one second of warmup, a stationary second, 92 metres at 46 m/s and a stationary second', () => {
  assert.equal(Math.abs(eyeZ(119)), 0)
  assert.equal(eyeZ(239), -92)
  assert.equal(eyeZ(299), -92)
  for (let i = 120; i <= 239; i++) assert.ok(Math.abs((eyeZ(i - 1) - eyeZ(i)) * 60 - 46) < 1e-9)
  assert.deepEqual(settings(720, 'temporal').inner, [854, 480])
  assert.deepEqual(settings(1080, 'spatial').inner, [1280, 720])
})

for (const compute of [true, false]) {
  const name = compute ? 'WGSL' : 'GLSL'
  test(
    name + ' preflight checks both field revisions, shared sky, 16 cells and the day graph',
    async () => {
      const device = createRecordingDevice({ compute })
      try {
        assert.deepEqual(
          (await field(device, false)).map((v) => v.cpu),
          [0.2, 0.8],
        )
        const sky = await joint(device, false)
        assert.equal(sky.evaluations, 61)
        assert.deepEqual(
          sky.frames.map((r) => r.completed),
          [1, 1, 1, 1, 5, 5],
        )
        const tile = await cells(device, false)
        assert.equal(tile.samples, 16)
        for (const v of [tile.nearest, tile.next, tile.edge])
          assert.ok(v.expected.flat().every(Number.isFinite))
        const trace = await day(device, 'base')
        try {
          for (let i = 0; i < 31; i++) {
            assert.equal((await trace.next(false)).data.seq, i)
            device.clear()
          }
        } finally {
          trace.close()
        }
        assert.deepEqual(device.live, [])
      } finally {
        device.dispose()
      }
    },
  )
  test(
    name + ' road plans, shadow dependencies, retained intermediates and failure release',
    async () => {
      const device = createRecordingDevice({ compute })
      try {
        for (const [index, mode] of modes.entries()) {
          const height = heights[index]
          const road = await driving(device, height, mode, mode === 'taa')
          try {
            const frames: Evidence[] = []
            const full = mode === 'temporal'
            for (let seq = 0; seq < (full ? route.warm + route.frames : 2); seq++) {
              const input = await road.prepare(seq)
              assert.ok(input.center <= input.z && input.z - input.center < 0.25)
              road.draw(seq)
              const r = evidence(road.view, height, mode, seq)
              assert.deepEqual(r.shadowReads.map((v) => v.pass).sort(), [
                'atmosphere.aerial',
                'lighting.direct',
                'volume.march',
              ])
              assert.ok(
                r.shadowReads.every(
                  (v) => v.valid && v.producer === 'cloud.shadow' && v.revision === r.light[3],
                ),
              )
              frames.push(r)
              assert.ok(r.patches > 0 && r.bytes > 0 && r.bytes < 1024 * 1024 * 1024)
              assert.deepEqual(device.surfaceSize, [(height * 16) / 9, height])
              if (seq === 0) {
                const report = road.view.inspect()
                const { width, inner } = settings(height, mode)
                for (const [id, expected] of Object.entries({
                  'scene.depth': inner,
                  'scene.color': inner,
                  'scene.resolved': [width, height],
                  'display.color': [width, height],
                }))
                  assert.deepEqual(report.resources.find((r) => r.id === id)?.size.slice(0, 2), expected)
                assert.ok(road.instances > 300)
                assert.ok(report.passes.length < 512)
              }
              device.clear()
            }
            if (full) {
              const rates = cadence(frames)
              assert.ok(rates.pass, JSON.stringify(rates))
              assert.deepEqual(
                rates.stats.map((r) => r.first),
                [151, 153, 155, 155],
              )
              assert.throws(() => cadence(frames.slice(1)), /Incomplete/)
            }
          } finally {
            road.close()
          }
          assert.deepEqual(device.live, [])
        }
        const original = device.createPipeline
        device.createPipeline = async () => {
          throw Error('injected pipeline failure')
        }
        await assert.rejects(driving(device, 90, 'native', false))
        device.createPipeline = original
        assert.deepEqual(device.live, [])
      } finally {
        device.dispose()
      }
    },
  )
}
