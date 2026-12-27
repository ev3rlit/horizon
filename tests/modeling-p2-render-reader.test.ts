import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reserveP2 } from '../examples/procedural-modeling/p2-trials.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../packages/rendering/src/backend'
import { corridor } from '../examples/procedural-modeling/corridor.js'
import { cpuSamples } from '../examples/procedural-modeling/p2-probes.js'
import { frameStamp, p2Size, corridorCamera } from '../examples/procedural-modeling/p2-scene.js'
import { openP2Reader, readP2Samples, p2Statistics } from '../examples/procedural-modeling/p2-reader.js'

function floats(width: number, height: number, channels: number) {
  return { width, height, channels, data: new Float32Array(width * height * channels) }
}
function fixture(seed: 42 | 43, pose: 0 | 1) {
  const { artifact } = corridor({ seed, pose, budget: 'high' })
  const linear = floats(8, 4, 4),
    visible = floats(...p2Size, 4),
    depth = floats(...p2Size, 1)
  const points = cpuSamples(artifact, seed, pose)
  const addresses = points.map(
    ({ texel: [x, y], pixel: [u, v], instance, triangle, rgba, centreDepth }) => {
      const at = y * 8 + x,
        pixel = v * p2Size[0] + u
      linear.data.set(rgba, 4 * at)
      visible.data.set(
        [
          artifact.instances.findIndex((d) => d.id === instance) + 1,
          triangle + 1,
          x + 1,
          frameStamp(artifact, seed, pose),
        ],
        4 * pixel,
      )
      depth.data[pixel] = centreDepth
      return { at, pixel }
    },
  )
  function read() {
    const rows = readP2Samples(artifact, seed, pose, linear, visible, depth)
    return {
      seed,
      pose,
      frame: pose,
      world: 'corridor-' + seed,
      revision: artifact.revision,
      camera: corridorCamera,
      rows,
    }
  }
  return { read, addresses, linear, visible, depth }
}

test('B03: reject W-only error, moved scratch, missing samples, stale IDs and same-pixel occlusion', () => {
  const { read, addresses: a, linear, visible, depth } = fixture(43, 1)
  assert.ok(read().rows.every((r) => !r.issues.length))
  linear.data[4 * a[0].at + 3] += 0.001
  linear.data[4 * a[1].at + 1] = 0.5
  linear.data[4 * a[2].at] = NaN
  linear.data.fill(-1, 4 * a[3].at, 4 * a[3].at + 4)
  linear.data[4 * a[4].at] += 0.004
  depth.data[a[5].pixel] -= 0.00001
  visible.data[4 * a[6].pixel + 1]++
  visible.data[4 * a[7].pixel + 3]--
  visible.data[4 * a[8].pixel + 2]++
  const failed = read().rows.map((r) => r.issues)
  assert.deepEqual(failed[0], ['v'])
  assert.deepEqual(failed[1], ['scratch', 'scratch-moved'])
  assert.ok(failed[2].includes('nonfinite'))
  assert.ok(failed[3].includes('unwritten'))
  assert.deepEqual(failed.slice(4, 9), [
    ['wear'],
    ['depth'],
    ['occluded-or-wrong-face'],
    ['revision'],
    ['chart'],
  ])
  assert.ok(failed.slice(9).every((list) => !list.length))
  visible.channels = 1
  assert.throws(read, /Invalid readback/)
})

test('B03: first worst key per component across all four fixed inputs, never fill in a missing pose', () => {
  const runs = (['webgpu', 'webgl2'] as const).flatMap((api) =>
    ([43, 42] as const).map((seed) => ({
      api,
      seed,
      frames: ([0, 1] as const).map((pose) => fixture(seed, pose).read()),
    })),
  )
  const stats = p2Statistics(runs)
  assert.equal(stats.count, 256)
  assert.deepEqual(stats.failed, [])
  for (const { count, max, mean, worst, limit } of stats.components) {
    assert.equal(count, 256)
    assert.ok(max !== null && mean !== null && max >= mean && max <= limit)
    assert.match(worst!, /^webgl2\/42\//)
  }
  assert.equal(stats.components[1].worst, 'webgl2/42/0/m0/A')
  assert.equal(p2Statistics([runs[0]]).count, 64)
  assert.throws(() => p2Statistics([runs[0], runs[0]]), /duplicate/)
  runs[0].frames.pop()
  assert.throws(() => p2Statistics(runs), /Missing/)
})

for (const compute of [false, true])
  test(
    'B03: read frames 0 and 1 in order and reject empty recorder results on ' +
      (compute ? 'WGSL' : 'GLSL'),
    async () => {
      const device = createRecordingDevice({ compute })
      const reader = await openP2Reader(device, 42)
      try {
        await assert.rejects(reader.draw(1), /once/)
        const pending = reader.draw(0)
        await assert.rejects(reader.draw(1), /once/)
        const frames = [await pending, await reader.draw(1)]
        await assert.rejects(reader.draw(1), /once/)
        const { failed } = p2Statistics([{ api: compute ? 'webgpu' : 'webgl2', seed: 42, frames }])
        assert.equal(failed.length, 64)
        assert.ok(failed.every((r) => r.issues.includes('depth') && r.issues.includes('revision')))
      } finally {
        reader.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    },
  )

test('B03: reserve each of four slots once, block incomplete evidence and changes to the build', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'b03-trials-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const attempts = (['webgl2', 'webgpu'] as const).flatMap((api) =>
    ([42, 43] as const).map((seed) => ({ api, seed, build: 'same' })),
  )
  for (const [i, run] of attempts.entries()) {
    const { dir, previous } = reserveP2(root, run)
    assert.equal(previous.length, i)
    const next = attempts[(i + 1) % 4]
    assert.throws(() => reserveP2(root, next), /Interrupted reservation/)
    const write = (status: string, frames: unknown = []) =>
      writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...run, status, frames }))
    for (const status of ['running', 'failed']) {
      write(status)
      assert.throws(() => reserveP2(root, next), /interrupted trial/)
    }
    const frames = ([0, 1] as const).map((pose) => fixture(run.seed, pose).read())
    write('complete', frames)
    assert.throws(() => reserveP2(root, { ...next, build: 'changed' }), /prior build/)
    assert.throws(() => reserveP2(root, run), /EEXIST/)
  }
})
