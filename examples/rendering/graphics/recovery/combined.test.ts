import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { combined, shifts, length } from './combined'

for (const compute of [false, true])
  test(
    'projected ground, lighting and shutter share one changing view, compute=' + compute,
    async () => {
      const d = createRecordingDevice({ compute })
      try {
        for (const shift of shifts) {
          const scene = await combined(d, shift)
          try {
            const moves: number[] = []
            for (let i = 0; i < length(shift); i++) {
              const r = await scene.frame(i)
              const { ticket, reads, cycles } = r
              assert.equal(ticket.seq, i)
              assert.equal(ticket.cut, i === 0 || i === 18)
              assert.deepEqual(r.output, [320, 180])
              assert.deepEqual(
                r.inner,
                r.output.map((n) => Math.ceil((n * ticket.scale[0]) / ticket.scale[1])),
              )
              if (ticket.storage === 'revalidate') moves.push(i)
              assert.equal(r.capture, null)
              assert.equal(r.timing, null)
              const ran = r.ran.filter((k) =>
                [
                  'geometry.draw',
                  'marker.hit',
                  'terrain.draw',
                  'atmosphere.aerialPrefixes',
                  'temporal.accumulate',
                  'motionBlur.apply',
                  'probe.frame',
                  'toneMapping',
                  'present.show',
                ].includes(k),
              )
              assert.deepEqual(ran, [
                'geometry.draw',
                'marker.hit',
                'terrain.draw',
                'atmosphere.aerialPrefixes',
                'temporal.accumulate',
                'motionBlur.apply',
                'probe.frame',
                'toneMapping',
                'present.show',
              ])
              assert.deepEqual(
                d.commands.flatMap((v) => (v.kind === 'begin' ? [v.frame] : [])),
                [ticket.submission],
              )
              const draws = d.commands.filter(
                (c) => c.kind === 'raster' && ran.slice(0, 3).includes(c.label),
              )
              assert.equal(draws.length, 3)
              const first = draws[0]
              if (first.kind !== 'raster') assert.fail()
              assert.ok(first.depth)
              for (const [index, draw] of draws.entries()) {
                if (draw.kind !== 'raster') assert.fail()
                assert.equal(draw.depth?.texture, first.depth.texture)
                assert.equal(draw.depth?.load, index ? 'load' : 'clear')
                assert.equal(draw.colors.length, 4)
                draw.colors.forEach((t, j) => assert.equal(t.texture, first.colors[j].texture))
              }
              assert(cycles.reduce((n, v) => n + Number(v[2]), 0) <= 3)
              assert.equal(reads.length, 4)
              for (const { copy, next, mix, revision, valid, producer } of reads) {
                assert(valid && producer === 'cloud.shadow')
                const expected = reads[0]
                assert.deepEqual(
                  [copy, next, mix, revision],
                  [expected.copy, expected.next, expected.mix, expected.revision],
                )
              }
              d.clear()
            }
            assert.deepEqual(moves, shift === 'down' ? [12, 24, 36] : [30, 60, 90])
          } finally {
            scene.close()
          }
          assert.deepEqual(d.live, [])
        }
      } finally {
        d.dispose()
      }
    },
  )
