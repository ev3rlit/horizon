// Offline check of the saved 01 baseline. A fresh run can be supplied as a directory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const dir =
  process.argv.slice(2).find((arg) => !arg.startsWith('--')) ??
  fileURLToPath(new URL('./evidence/01/', import.meta.url))
const read = (path) => readFileSync(resolve(dir, path))
const report = JSON.parse(read('observations.json'))
const inputs = JSON.parse(read('inputs.json'))
assert.deepEqual(report.changedInputs, [])
assert.equal(report.runs.length, 4)
assert.ok('examples/passage/scene.ts' in inputs)
assert.ok('examples/passage/audio/here-for-a-moment.wav' in inputs)
console.log(report.head, report.node, report.browser, Object.keys(inputs).length, 'inputs')
if (process.argv.includes('--check-inputs')) {
  const changed = Object.entries(inputs).filter(([p, expected]) => {
    try {
      return createHash('sha256').update(readFileSync(p)).digest('hex') !== expected
    } catch {
      return true
    }
  })
  assert.deepEqual(
    changed.map(([p]) => p),
    [],
  )
}

const images = {}
const cameras = {}
for (const api of ['webgpu', 'webgl2']) {
  const byTask = (name) => report.runs.find((r) => r.api === api && r.task === name)
  const exact = byTask('exact')
  const player = byTask('player')
  for (const run of [exact, player]) {
    assert.deepEqual(run.errors, [])
    assert.deepEqual(run.adapter.size, [696, 300])
  }
  assert.equal(exact.timing.language, api === 'webgpu' ? 'wgsl' : 'glsl')
  const gpu = exact.timing.observations.filter((o) => Number.isFinite(o.gpu) && o.gpu > 0)
  console.log(api, 'timer', exact.adapter.timer, 'GPU samples', gpu.length)
  assert.equal(exact.frames.length, 11)
  for (const [index, row] of exact.frames.entries()) {
    assert.deepEqual([row.before, row.frame, row.submitted, row.adopted], [index, index + 1, 1, 1])
    assert.deepEqual(row.world, ['passage', 1])
    assert.deepEqual(row.passes, ['sky', 'castShadow', 'traveller', 'expose', 'shutter', 'screen'])
  }
  const at = Object.fromEntries(exact.frames.map((row) => [row.name, row]))
  // Record the current anomaly. A change here needs comparison with the old evidence.
  for (const [key, time, cut] of [
    ['before45', 45 - 1 / 60, true],
    ['cut45', 45, true],
    ['before108', 108 - 1 / 60, true],
    ['through108', 108, true],
    ['rewind', 107, true],
    ['seek108', 108, true],
    ['repeat108', 108, false],
    ['shortSeek', 108.1, false],
    ['beforeEnd', 120 - 1 / 60, true],
    ['end', 120, false],
    ['handoff', 120, false],
  ]) {
    assert.deepEqual([at[key].request.time, at[key].request.cut], [time, cut])
  }
  assert.deepEqual(at.through108.camera, at.seek108.camera)
  assert.deepEqual(at.through108.camera, at.repeat108.camera)
  const pose = (camera) => [...camera.position, ...camera.rotation, camera.near, camera.fov]
  const start = pose(at.handoff.camera)
  const error = Math.max(...pose(at.end.camera).map((x, i) => Math.abs(x - start[i])))
  console.log(api, 'handoff max component delta', error)
  assert.ok(error < 1e-12)
  assert.equal(at.end.walking, false)
  assert.equal(at.handoff.walking, true)
  cameras[api] = exact.frames.map((row) => row.camera)
  assert.equal(player.ready.api, api)
  assert.equal(player.firstFoot.vehicle, 'foot')
  assert.ok(+player.walk.steps >= 2)
  assert.deepEqual(player.phases, ['foot', 'approach', 'mount', 'ride'])
  assert.ok(+player.ride.speed > 4)
  const shots = (images[api] = {})
  for (const key of [
    'before45',
    'cut45',
    'through108',
    'seek108',
    'repeat108',
    'end',
    'handoff',
    'ride',
  ]) {
    const png = PNG.sync.read(read(api + '-' + key + '.png'))
    assert.deepEqual([png.width, png.height], [696, 300])
    shots[key] = png.data
  }
  assert.ok(!shots.before45.equals(shots.cut45))
  assert.ok(shots.through108.equals(shots.seek108) && shots.through108.equals(shots.repeat108))
  assert.ok(shots.end.equals(shots.handoff))
}
assert.deepEqual(cameras.webgpu, cameras.webgl2)
for (const key of ['before45', 'cut45', 'through108', 'handoff']) {
  const a = images.webgpu[key]
  const b = images.webgl2[key]
  let changed = 0,
    peak = 0,
    sum = 0
  for (let i = 0; i < a.length; i += 4) {
    let delta = 0
    for (let k = i; k < i + 3; k++) {
      const diff = Math.abs(a[k] - b[k])
      delta = Math.max(delta, diff)
      sum += diff
    }
    if (delta) changed++
    peak = Math.max(peak, delta)
  }
  console.log(key, { changed, peak, meanRGB: sum / (696 * 300 * 3) })
}
