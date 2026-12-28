import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Recheck archived D22 reports offline. A new device run belongs in basalt/verify.mjs.
function report(name) {
  const file = new URL(`../examples/rendering/basalt/measurements/${name}.json`, import.meta.url)
  const result = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(result.errors, [])
  return result
}

function timing({ intervals, fps, p95 }, count) {
  assert.equal(intervals.length, count)
  assert.ok(intervals.every((ms) => Number.isFinite(ms) && ms > 0))
  const mean = intervals.reduce((total, ms) => total + ms, 0) / count
  assert.ok(Math.abs(fps - 1000 / mean) < 1e-9)
  const sorted = intervals.toSorted((a, b) => a - b)
  assert.equal(p95, sorted[Math.ceil(0.95 * count) - 1])
  return `${fps.toFixed(2)} FPS, p95 ${p95.toFixed(1)} ms, max ${sorted.at(-1).toFixed(1)} ms`
}

function compare(change, restore, [width, height]) {
  for (const delta of [change, restore]) {
    assert.equal(delta.changed / (width * height), delta.fraction)
    assert.ok(delta.mae >= 0)
  }
  assert.ok(change.fraction > 0.001)
  assert.ok(restore.mae < 0.1)
}

for (const api of ['webgpu', 'webgl2']) {
  for (const [width, height] of [
    [1920, 1080],
    [3840, 2160],
  ]) {
    test(`D22 archive · ${api} at ${width}×${height} separates stationary and moving submissions`, (t) => {
      const data = report(`${api}-${height}`)
      const { hardware, initial, profile, walkStart, walkEnd } = data
      assert.equal(data.api, api)
      assert.equal(data.height, height)
      assert.deepEqual(hardware.size, [width, height])
      for (const state of [initial, profile, walkStart, walkEnd]) {
        assert.equal(state.api, api)
        assert.equal(state.size, hardware.size.join('x'))
        assert.equal(Number(state.plumes), 1_643_012)
      }
      assert.equal(Number(initial.instances), 58_594)
      assert.equal(profile.view, '1')
      assert.equal(profile.auto, 'false')
      assert.ok(Number(profile.gpuSamples) > 0 && Number(profile.gpu) > 0)
      for (const pose of [walkStart, walkEnd]) {
        assert.equal(pose.view, '4')
        assert.equal(pose.auto, 'true')
      }
      assert.notEqual(walkStart.z, walkEnd.z)
      assert.ok(Number(walkEnd.time) > Number(walkStart.time))
      t.diagnostic('stationary · ' + timing(data.timing, 180))
      t.diagnostic('moving · ' + timing(data.walk, 720))
      compare(data.still, data.restored, hardware.size)
    })
  }
}

test('D22 archive · the editor records changes and restores in both views', () => {
  const data = report('editor')
  compare(data.reduced, data.restored, data.hardware.size)
  compare(data.raised, data.closeRestored, data.hardware.size)
})
