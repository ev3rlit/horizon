// Run with Node from any directory. The trip replay uses the repo's tsx and source path mapping.
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const url = (path) => new URL(path, import.meta.url)
const json = (path) => JSON.parse(readFileSync(url(path)))
let visits = 0,
  ticks = 0,
  points = 0,
  interactiveTicks = 0,
  interactivePoints = 0
for (const api of ['webgpu', 'webgl2']) {
  for (let i = 1; i <= 20; i++) {
    const code = 'D' + String(i).padStart(2, '0')
    const report = json('checks/' + api + '/' + code + '.json')
    assert.equal(report.code, code)
    assert.equal(report.api, api)
    assert.deepEqual(report.errors, [])
    assert.ok(existsSync(url('frames/' + code + '.jpg')))
    if (i === 13) assert.notEqual(report.start, report.end)
    else {
      assert.ok(report.start.frames >= 12)
      assert.ok(report.actions.length > 0)
      for (const step of report.actions)
        assert.ok(step.frames > report.start.frames && step.detail.passes > 0)
    }
    visits++
  }
  for (const scene of ['sunset', 'D06', 'D06-plain', 'D08', 'D19', 'D20']) {
    const f = json('focus/' + api + '/' + scene + '.json')
    assert.equal(f.api, api)
    assert.deepEqual(f.size, [1280, 720])
    assert.deepEqual(f.errors, [])
    const sorted = f.intervalMs.toSorted((a, b) => a - b)
    assert.equal(sorted.length, 120)
    assert.ok(sorted[0] > 0)
    assert.equal(f.medianMs, (sorted[59] + sorted[60]) / 2)
    assert.equal(f.p95Ms, sorted[113])
    const candidate = api === 'webgpu' ? 'webgpu-each' : 'webgl2-batch'
    const alt = json('schedule/' + candidate + '/' + scene + '.json')
    assert.equal(alt.api, api)
    assert.deepEqual(alt.errors, [])
    assert.deepEqual(alt.eye, f.eye)
    assert.deepEqual(alt.size, f.size)
    assert.equal(alt.intervalMs.length, 120)
    assert.equal(alt.p95Ms, alt.intervalMs.toSorted((a, b) => a - b)[113])
    console.log(
      api,
      scene,
      'median',
      f.medianMs.toFixed(2),
      'p95',
      f.p95Ms.toFixed(2),
      'ms',
      'rate',
      (120000 / sorted.reduce((sum, n) => sum + n, 0)).toFixed(1),
    )
  }
  const hud = json('interactive/' + api + '/hud.json')
  assert.equal(hud.api, api)
  assert.deepEqual(hud.errors, [])
  assert.deepEqual(
    hud.screens.map((s) => s.name),
    ['controls', 'D06-desktop', 'catalogue', 'D08-desktop', 'D08-portrait', 'D08-landscape'],
  )
  for (const shot of hud.screens) {
    assert.deepEqual(shot.box, [0, 0, ...shot.viewport])
    assert.equal(shot.text, '')
    assert.equal(shot.fullscreen, !['D08-portrait', 'D08-landscape'].includes(shot.name))
    const [w, h] = shot.pixels
    assert.ok(Math.abs(w - (h * shot.viewport[0]) / shot.viewport[1]) <= 2)
  }
  assert.equal(hud.motions.length, 3)
  for (const { start, walked, turned } of hud.motions) {
    assert.notDeepEqual(start.eye, walked.eye)
    assert.notDeepEqual(turned.target, walked.target)
  }
  assert.notEqual(hud.passage.from, hud.passage.to)
  assert.deepEqual(hud.replayed.eye, hud.motions[0].turned.eye)
  assert.deepEqual(hud.replayed.target, hud.motions[0].turned.target)
  for (const folder of ['trips', 'interactive']) {
    const base = folder + '/' + api + '/'
    const input = ['D19', 'D20'].map((id) => fileURLToPath(url(base + id + '-inputs.json')))
    const report = JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'examples/rendering/demos/expedition/replay.mjs', ...input],
        { cwd: root, env: { ...process.env, TSX_TSCONFIG_PATH: 'examples/rendering/tsconfig.json' } },
      ),
    )
    for (const trip of report) {
      const saved = json(base + trip.id + '.json')
      assert.deepEqual(saved.errors, [])
      for (const key of ['api', 'verifiedCameraAndMetrics', 'inputFrames', 'states', 'result'])
        assert.deepEqual(trip[key], saved.replay[key])
      if (folder === 'trips') {
        ticks += trip.inputFrames
        points += trip.verifiedCameraAndMetrics
      } else {
        assert.equal(saved.offer, trip.id === 'D19' ? '표본 기록' : '장갑판 교환')
        interactiveTicks += trip.inputFrames
        interactivePoints += trip.verifiedCameraAndMetrics
      }
    }
  }
}
const a = PNG.sync.read(readFileSync(url('frames/D06.png')))
const b = PNG.sync.read(readFileSync(url('frames/D06-plain.png')))
const shot = json('focus/webgpu/D06.json')
assert.deepEqual(shot.eye, json('focus/webgpu/D06-plain.json').eye)
for (const [name, png] of [
  ['D06', a],
  ['D06-plain', b],
  ['sunset', PNG.sync.read(readFileSync(url('frames/sunset.png')))],
]) {
  assert.equal(png.width, 1280)
  assert.equal(png.height, 720)
  let total = 0
  for (let i = 0; i < png.data.length; i += 4)
    total += png.data[i] * 0.2126 + png.data[i + 1] * 0.7152 + png.data[i + 2] * 0.0722
  assert.ok(Math.abs(total / (1280 * 720) - json('focus/webgpu/' + name + '.json').meanCodeValue) < 1e-8)
}
assert.equal(a.data.equals(b.data), false)
console.log({ visits, ticks, points, interactiveTicks, interactivePoints })
