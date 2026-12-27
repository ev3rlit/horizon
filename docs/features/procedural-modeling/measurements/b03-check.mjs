// Read-only acceptance check for the completed prefix of the four B03 trials.
// node --import tsx b03-check.mjs <path to p2 or b03> [number of completed trials]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { difference } from '../../../../packages/rendering/tools/images.ts'
import { p2Statistics } from '../../../../examples/procedural-modeling/p2-reader.ts'

const [root, length = '4'] = process.argv.slice(2)
const order = ['webgl2-42', 'webgl2-43', 'webgpu-42', 'webgpu-43']
assert.ok(root && /^[1-4]$/.test(length))
const names = order.slice(0, Number(length))
assert.deepEqual(
  readdirSync(root)
    .filter((s) => s.startsWith('web'))
    .sort(),
  names,
)
const saved = (name) =>
  readFileSync(new URL('../verification/p2/' + name + '.jsonl', import.meta.url), 'utf8')
    .trimEnd()
    .split('\n')
    .map(JSON.parse)
const cpu = saved('cpu')
const scenes = saved('frames').filter((s) => s.budget === 'high')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const runs = []
let depthMax = 0
for (const name of names) {
  const folder = join(root, name)
  const raw = readFileSync(join(folder, 'report.json'))
  const r = JSON.parse(raw)
  assert.equal(r.api + '-' + r.seed, name)
  assert.equal(r.status, 'complete')
  assert.equal(r.step, 'complete')
  assert.equal(r.error, '')
  assert.equal(r.stage, 'B03')
  assert.equal(r.budget, 'high')
  assert.equal(r.remaining, 3 - runs.length)
  assert.match(r.build, /^[a-f0-9]{40}$/)
  assert.ok(r.browser && r.adapter && !/swiftshader|software|llvmpipe/i.test(r.adapter))
  if (runs.length) {
    assert.equal(r.build, runs[0].build)
    assert.equal(r.browser, runs[0].browser)
    assert.ok(Date.parse(r.stamp) > Date.parse(runs.at(-1).stamp))
  }
  const prior = runs.find((t) => t.api === r.api)
  if (prior) assert.equal(r.adapter, prior.adapter)
  assert.equal(r.frames.length, 2)
  assert.equal(r.inputs.length, 2)
  for (const [pose, f] of r.frames.entries()) {
    const { seed } = r
    const target = scenes.find((s) => s.seed === seed && s.pose === pose)
    const { source, sites, revision, camera, size } = target
    assert.deepEqual(r.inputs[pose], { seed, pose, source, sites, revision })
    assert.deepEqual(r.size, size)
    assert.deepEqual(f.camera, camera)
    assert.deepEqual(
      [f.seed, f.pose, f.frame, f.revision, f.world],
      [seed, pose, pose, revision, 'corridor-' + seed],
    )
    assert.equal(f.image, 'pose-' + pose + '.png')
    const bytes = readFileSync(join(folder, f.image))
    assert.equal(sha(bytes), f.sha256)
    const image = PNG.sync.read(bytes)
    assert.deepEqual([image.width, image.height], size)
    assert.ok(
      image.data.some((value, i) => i % 4 !== 3 && value !== image.data[i % 4]),
      'Blank frame',
    )
    const expected = cpu.filter((row) => row.seed === seed && row.pose === pose)
    assert.equal(expected.length, 32)
    assert.equal(f.rows.length, 32)
    for (const [i, measured] of f.rows.entries()) {
      const { gpu, identity, depth, error, issues, ...point } = measured
      const key = [name, pose, point.part, point.id].join('/')
      assert.deepEqual(point, expected[i], key)
      assert.deepEqual(issues, [], key)
      const draw = target.draws.findIndex((d) => d.id === point.instance && d.part === point.part)
      assert.ok(draw >= 0)
      assert.deepEqual(
        identity,
        [draw + 1, point.triangle + 1, 1 + point.texel[0], revision * 4 + 2 * (seed - 42) + pose + 1],
        key,
      )
      assert.ok(Number.isFinite(depth) && Math.abs(depth - point.centreDepth) <= 1e-6, key)
      depthMax = Math.max(depthMax, Math.abs(depth - point.centreDepth))
      assert.equal(gpu.length, 4)
      assert.ok(gpu.every(Number.isFinite), key)
      assert.equal(gpu[1] >= 0.5, point.id === 'A', key)
      const [x, y, z] = point.local
      const world = [
        10 * point.texel[0] + 5 + x,
        pose ? 0.5 + 0.8 * y + 0.6 * z : y,
        pose ? 3 - 0.6 * y + 0.8 * z : 3 + z,
      ]
      world.forEach((v, j) => assert.ok(Math.abs(v - point.world[j]) < 1e-7, key))
      assert.ok(Math.abs(Math.max(0, Math.min(1, world[1] / 4)) - point.rgba[0]) < 1e-7, key)
      assert.deepEqual(
        error,
        gpu.map((v, c) => Math.abs(v - point.rgba[c])),
        key,
      )
      assert.ok(
        error.every((e, c) => e <= (c < 2 ? 1 / 255 : 1e-5)),
        key,
      )
    }
  }
  assert.notEqual(r.frames[0].sha256, r.frames[1].sha256)
  assert.deepEqual(r.stats, p2Statistics([r]))
  runs.push(r)
  assert.deepEqual(r.overall, runs.length === 4 ? p2Statistics(runs) : null)
  console.log(name, r.stats.count, sha(raw))
}
const all = p2Statistics(runs)
assert.equal(all.count, 64 * runs.length)
assert.deepEqual(all.failed, [])
const rows = runs.flatMap((r) => r.frames.flatMap((f) => f.rows))
// The report uses JS doubles for the verdict. Check the four channels separately
// with the rendering tools at f32 precision, with no colour encoding.
for (const [i, c] of all.components.entries()) {
  const picture = (field) => ({
    width: 8,
    height: rows.length / 8,
    channels: 1,
    data: Float32Array.from(rows, (row) => row[field][i]),
  })
  const d = difference(picture('gpu'), picture('rgba'), { channels: 1, unit: 1 })
  assert.equal(d.count, c.count)
  assert.ok(Math.abs(d.mean - c.mean) < 1e-7 && Math.abs(d.max - c.max) < 1e-7)
}
console.log({ samples: all.count, depthMax, components: all.components })

// Only compare complete, validated pairs. These display-space differences
// describe the saved PNGs and never decide the linear sample verdict.
function picture(run, pose) {
  const path = join(root, run.api + '-' + run.seed, run.frames[pose].image)
  const { width, height, data } = PNG.sync.read(readFileSync(path))
  return { width, height, channels: 4, data: Uint32Array.from(data) }
}
for (const gpu of runs.filter((run) => run.api === 'webgpu')) {
  const gl = runs.find((run) => run.api === 'webgl2' && run.seed === gpu.seed)
  for (const [pose, frame] of gpu.frames.entries()) {
    const a = picture(gl, pose)
    const b = picture(gpu, pose)
    const rgb = difference(a, b, { channels: 3, unit: 1 })
    const linearMismatches = frame.rows.filter((row, i) =>
      row.gpu.some((v, c) => v !== gl.frames[pose].rows[i].gpu[c]),
    ).length
    let pixels = 0
    let worst = null
    for (let i = 0; i < a.data.length; i += 4) {
      let changed = false
      for (let c = 0; c < 3; c++) {
        const webgl2 = a.data[i + c]
        const webgpu = b.data[i + c]
        if (webgl2 === webgpu) continue
        changed = true
        if (!worst && Math.abs(webgl2 - webgpu) === rgb.max) {
          const x = (i / 4) % a.width
          const y = Math.floor(i / 4 / a.width)
          worst = { x, y, channel: 'RGB'[c], webgl2, webgpu }
        }
      }
      if (changed) pixels++
    }
    console.log(JSON.stringify({ seed: gpu.seed, pose, linearMismatches, rgb, pixels, worst }))
  }
}
