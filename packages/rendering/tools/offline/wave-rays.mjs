// Narrow orthographic receiver for the actual camera-ray sampler and native material program.
// The detector follows the nominal wave, but neither its two measured crossings nor the
// jittered sample values are supplied to the material.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { freezeFrame } from '@everlight/rendering/offline'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { sensor, halfMax } from './wave-sensor.mjs'
import { spp, names } from './metrics.mjs'
const [dest, extra] = process.argv.slice(2)
const engine = nativeExecutor({ workers: 8 })
const width = 16384,
  pitch = 1.4 / width
const timeline = Array.from({ length: 288 }, (_, n) => n)
const results = []
try {
  for (const index of [0, 1])
    for (const edit of [0, 1, 2]) {
      const { world, document, reach, original } = sensor(index, edit, extra === 'reopen')
      const frame = (time, n) => {
        const pos = (reach * time) / 12
        return freezeFrame(
          {
            world,
            document,
            size: [width, 1],
            camera: {
              projection: 'orthographic',
              height: pitch,
              near: 0.01,
              far: 10,
              position: index ? [pos, 1, 2] : [0, 72 + pos, -58],
              rotation: index ? [0, 0, 0, 1] : [0, 0, Math.SQRT1_2, Math.SQRT1_2],
            },
          },
          { time, frame: n },
        )
      }
      const offsets = [-1, 1].map(
        (sign) => Math.round(width / 2 + (sign * reach * 0.001975) / pitch) - 4,
      )
      const pts = Uint32Array.from([
        width / 2,
        ...offsets.flatMap((i) => Array.from({ length: 9 }, (_, j) => i + j)),
      ])
      const inspect = (time, n, limit) => {
        const f = frame(time, n)
        const plan = engine.prepare(f, scanPolicy(limit))
        try {
          const { values } = plan.read(pts, 0, limit)
          return spp
            .filter((k) => k <= limit)
            .map((k) => {
              const read = (i) => {
                let sum = 0
                for (let j = 0; j < k; j++) sum += values[(limit * i + j) * 9]
                return sum / k
              }
              const peak = read(0)
              if (time === 0) {
                assert(values.every((v) => v === 0))
                return null
              }
              assert(peak > 0)
              const pair = offsets.map((x, i) => {
                const base = 1 + i * 9
                const pos = halfMax((j) => read(j + base), 0, 8, peak)
                return (x + 0.5 + pos - width / 2) * pitch
              })
              return (reach * time) / 12 + 0.5 * (pair[0] + pair[1])
            })
        } finally {
          plan.release()
        }
      }
      const positions = timeline.map((n) => inspect(n / 24, n, 256))
      for (const n of timeline.toReversed())
        assert.deepEqual(inspect(n / 24, n, 16), positions[n].slice(0, 1))
      for (const n of [0, 72, 144, 184, 216, 287])
        assert.deepEqual(inspect(n / 24, n, 64), positions[n].slice(0, 2))
      const base = inspect(7.68, undefined, 256)
      const rows = spp.map((count, i) => ({
        spp: count,
        values: positions.map((p) => p[i]),
        base: base[i],
      }))
      const name = names[index]
      results.push({ name, edit, pitch, reach, original, rows })
      writeFileSync(dest, JSON.stringify(results, null, 2) + '\n')
      console.log(name, edit, base)
    }
} finally {
  engine.close()
}
