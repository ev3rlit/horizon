import test from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { station, scenes, survey, surveyCount } from './survey'
import { air, airModes, airCount } from './air'

test('a tiled scatter keeps the same anchors on the shifted decimal grid', () => {
  const a = station(1),
    b = station(2)
  assert.deepEqual(b.window.centerXZ, [2799.9, -0.30000000000000004])
  assert.equal(a.gravel.length, 71)
  assert.equal(b.gravel.length, a.gravel.length)
  for (const [i, point] of a.gravel.entries()) {
    assert.equal(point.id, b.gravel[i].id)
    assert(Math.hypot(...point.position.map((v, j) => v - b.gravel[i].position[j])) < 1e-6)
  }
})

for (const compute of [false, true]) {
  test('survey uses shared targets in both orders, compute=' + compute, async () => {
    const d = createRecordingDevice({ compute })
    try {
      for (const mode of scenes) {
        const v = await survey(d, mode)
        try {
          for (let i = 0; i < surveyCount(mode); i++) {
            const r = await v.frame(i)
            const writers =
              surveyCount(mode) === 1
                ? ['geometry.draw', 'survey.hit', 'terrain.draw']
                : ['geometry.draw', 'terrain.draw']
            if (mode === 'reverse') writers.reverse()
            assert.deepEqual(r.writers, writers)
            assert(r.bytes > 0 && r.bytes < 4 * 1024 * 1024 && r.seen > 0)
            const draws = d.commands.filter((c) => c.kind === 'raster' && writers.includes(c.label))
            assert.equal(draws.length, 2 * writers.length)
            for (const [k, c] of draws.entries()) {
              if (c.kind !== 'raster') assert.fail()
              assert.equal(c.label, writers[k % writers.length])
              const first = draws[k - (k % writers.length)]
              if (first.kind !== 'raster') assert.fail()
              assert.equal(c.depth?.texture, first.depth?.texture)
              assert.equal(c.depth?.load, k % writers.length ? 'load' : 'clear')
              assert.equal(c.colors.length, 4)
              c.colors.forEach((x, j) => assert.equal(x.texture, first.colors[j].texture))
            }
            d.clear()
          }
        } finally {
          v.close()
        }
        assert.deepEqual(d.live, [])
      }
    } finally {
      d.dispose()
    }
  })
  test('aerial checkpoints do not advance a cloud publication, compute=' + compute, async () => {
    const d = createRecordingDevice({ compute })
    let prior: unknown
    try {
      for (const mode of airModes) {
        const v = await air(d, mode)
        const log = []
        try {
          for (let i = 0; i < airCount; i++) {
            const { light, cycles, shadowReads, bytes } = await v.frame(i)
            assert.equal(shadowReads.length, mode === 'airFull' ? 3 : 4)
            assert(bytes > 0 && bytes < 128 * 1024 * 1024)
            for (const r of shadowReads) {
              assert(r.valid && r.producer === 'cloud.shadow')
              assert.deepEqual([r.copy, r.next, r.mix, r.revision], light)
            }
            log.push({ light, cycles })
            d.clear()
          }
        } finally {
          v.close()
        }
        if (prior) assert.deepEqual(log, prior)
        prior = log
        assert.deepEqual(d.live, [])
      }
    } finally {
      d.dispose()
    }
  })
}
