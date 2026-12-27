// Offline only. Check the two retained hardware runs against authored edits and a fresh CPU pose.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PNG } from 'pngjs'
import { difference } from '../../../../packages/rendering/tools/images.ts'
import { plantReplay } from '../../../../examples/procedural-modeling/p4-plant-replay.ts'
import type { Evidence } from '../../../../examples/procedural-modeling/integrated-check.ts'

const read = (name: string) => readFileSync(new URL('./p34/' + name, import.meta.url))
const runs = ['webgl2', 'webgpu'].map(
  (api) => JSON.parse(read(api + '/report.json').toString()) as Evidence,
)

test('P3-B and P4-E: all edited caps and wind samples belonged to the accepted device frame', () => {
  const poses = plantReplay()
  for (const [i, run] of runs.entries()) {
    assert.equal(run.api, ['webgl2', 'webgpu'][i])
    assert.equal(run.build, runs[0].build)
    assert.equal(run.browser, runs[0].browser)
    assert.ok(run.adapter && !/swiftshader|software|llvmpipe/i.test(run.adapter))
    assert.equal(run.status, 'complete')
    assert.equal(run.captures.length, 11)
    assert.equal(run.resources.length, 3)
    for (const r of run.resources) {
      assert.ok(r.allocated > 0)
      assert.equal(r.released, r.allocated)
      assert.equal(r.remaining, 0)
    }
    for (const [j, c] of run.captures.entries()) {
      const subject = j < 4 ? 'B04' : j < 8 ? 'B05' : 'plant'
      const tick = j % 4
      assert.deepEqual([c.subject, c.tick, c.revision, c.frame], [subject, tick, tick, tick])
      const sample = c.sample!
      assert.deepEqual(c.camera, runs[0].captures[j].camera)
      assert.equal(sample.stamp, (subject === 'B04' ? 496 : 2) + 2048 * tick)
      const bytes = c.writes
        .filter((w) => ['scene.vertices', 'scene.indices'].includes(w.label))
        .reduce((n, w) => n + w.bytes, 0)
      assert.equal(bytes, c.geometryBytes)
      if (subject === 'plant') {
        const cpu = poses[tick]
        assert.deepEqual(sample.hit, cpu.hit)
        assert.deepEqual(sample.pixel, cpu.pixel)
        assert.deepEqual(c.pose?.bounds, cpu.bounds)
        assert.deepEqual(c.pose?.retained, { bind: 3, weights: 3 })
        assert.equal(c.pose?.sample.tick, tick)
        assert.equal(c.pose?.edit, 0)
        assert.equal(c.pose?.calls.length === 0, tick !== 0)
        assert.ok(Math.abs(sample.depth - 0.02) < 1e-6)
        assert.ok(bytes > 0)
      } else {
        const grid = subject === 'B04'
        const capY = (grid ? 2 : 6) + (tick === 3 ? 0.3 : 0.5)
        assert.equal(sample.hit.part, grid ? 'p15_15' : 'ship/armor/port')
        assert.equal(sample.hit.face[1], 'cap')
        assert.equal(sample.relativeX, tick < 2 ? -6 : -5.75)
        assert.ok(Math.abs(sample.depth - 0.1 / ((grid ? 300 : 36) - capY)) < 1e-6)
        const red = tick === 0 ? 0x31 : 0xc4
        assert.ok(Math.abs(sample.red - ((red / 255 + 0.055) / 1.055) ** 2.4) < 1e-5)
        if (tick) assert.equal(bytes, tick === 3 ? 6480 : 0)
      }
    }
  }
})

test('P3-B and P4-E: 11 hardware image pairs, RGB8, 1280 by 720', () => {
  for (const [j, ref] of runs[0].captures.entries()) {
    const [a, b] = runs.map((run) => {
      const c = run.captures[j]
      assert.equal(c.image, ref.subject + '-' + ref.tick + '.png')
      const raw = read(run.api + '/' + c.image)
      assert.equal(createHash('sha256').update(raw).digest('hex'), c.sha256)
      const { width, height, data } = PNG.sync.read(raw)
      assert.deepEqual([width, height], [1280, 720])
      return { width, height, channels: 4, data: Uint32Array.from(data) }
    })
    assert.deepEqual(difference(a, b, { channels: 3, unit: 1 }), {
      mean: 0,
      p99: 0,
      max: 0,
      count: 1280 * 720 * 3,
    })
  }
})
