// Verify both unmodified device reports and emit the compact evidence for the feature folder.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'

const devices = ['webgpu', 'webgl2']
const paths = process.argv.slice(2)
assert.equal(paths.length, 2, 'Pass the WebGPU and WebGL 2 artifact directories, in that order.')
const samples = devices.map((api, i) => {
  const directory = paths[i]
  const read = (suffix) => readFileSync(join(directory, api + suffix))
  const json = (suffix) => JSON.parse(read(suffix))
  const digest = (data) => createHash('sha256').update(data).digest('hex')
  const r = json('.json'),
    g = json('-gates.json'),
    t = json('-frames.json')
  assert.equal(g.api, api)
  assert.equal(r.api, api)
  assert.equal(g.device.adapter.fallback, false)
  assert.equal(g.device.isolated, true)
  assert.equal(r.project, 'motion-deformation')
  assert.equal(r.passed, true)
  assert.deepEqual(r.errors, [])
  assert.equal(r.stopped.subscriptions, 0)
  assert.ok(r.stopped.releases >= 3)
  assert.equal(r.results.edit.tick, '0')
  assert.equal(r.results.saved.tick, '0')
  for (const first of [2, 12]) {
    assert.deepEqual([...new Set(r.walk.slice(first, first + 10).map((p) => p.focus))].sort(), [
      'bench',
      'body',
      'drop',
      'press',
      'reach',
      'step',
      'twist',
      'wind',
    ])
  }
  const shots = [
    'edit',
    'bench',
    'step',
    'paused',
    'retreat',
    'reach',
    'grip',
    'twist',
    'sample',
    'press',
    'drop',
    'wind',
    'body',
    'reuse',
    'handoff',
    'copy',
    'saved',
  ]
  const images = Object.fromEntries(
    shots.map((key) => {
      const bytes = read('-' + key + '.png')
      const png = PNG.sync.read(bytes)
      assert.ok(png.width >= 900 && png.height >= 550)
      const colors = new Set()
      for (let y = Math.floor(png.height * 0.25); y < png.height * 0.87; y += 7)
        for (let x = Math.floor(png.width * 0.21); x < png.width * 0.72; x += 7)
          colors.add(png.data.readUInt32LE(4 * (y * png.width + x)))
      assert.ok(colors.size >= 100, key + ' viewport does not have enough distinct pixel values')
      return [key, digest(bytes)]
    }),
  )
  assert.equal(new Set(Object.values(images)).size, shots.length)
  const facts = Object.fromEntries(
    ['retreat', 'reach', 'grip', 'sample', 'drop', 'reuse', 'handoff'].map((name) => [
      name,
      r.results[name].facts.filter((s) =>
        /^(왼쪽 앞발|목표 거리|잡기|접촉 방향|LBS · 반경|DQS · 반경|혼합 · 반경|원본점|첫 접촉 · 기준|처짐 · 기준|공05A|지지 중|천 부착)/.test(
          s,
        ),
      ),
    ]),
  )
  assert.ok(facts.retreat.includes('왼쪽 앞발후퇴'))
  assert.ok(facts.reach.includes('목표 거리68.0 cm') && facts.reach.includes('잡기0'))
  assert.ok(facts.grip.includes('잡기1'))
  assert.ok(facts.sample.includes('LBS · 반경0.707') && facts.sample.includes('DQS · 반경1.000'))
  assert.ok(facts.handoff.includes('공05A에서 가져옴'))
  assert.ok(facts.drop.some((value) => value.includes('0.639 s / 0.639 s')))
  const frames = t.frames.filter((f) => f.tick > 0)
  const p95 = (xs) => xs.sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]
  const measured = frames.flatMap((f) => (f.gpuMs === undefined ? [] : [f.gpuMs]))
  assert.equal(measured.length, r.samples.measuredGpu)
  assert.equal(p95(frames.map((f) => f.intervalMs).filter(Number.isFinite)), r.samples.frameP95ms)
  assert.equal(p95(t.simulation.map((s) => s.ms)), r.samples.cpuTickP95ms)
  assert.equal(
    frames.reduce((n, f) => n + f.bufferBytes, 0),
    r.samples.submittedBufferBytes,
  )
  const { missing, ...stats } = r.samples
  return {
    api,
    artifacts: basename(directory),
    started: r.started,
    project: r.project,
    preflightBrowser: g.browser,
    adapter: g.device.adapter,
    renderer: r.gpu.devices.filter((d) => d.active).map((d) => d.deviceString),
    warnings: r.warnings.length,
    errors: r.errors,
    preflight: g.day.map(({ name, count, missing, timingSamples }) => ({
      name,
      count,
      missing,
      missingReasons:
        timingSamples?.flatMap((r) => (r.missing ? [r.missing] : [])) ?? (missing ? null : []),
    })),
    afterPreflight: g.finished.stats,
    route: r.walk.map((p) => p.focus),
    actions: r.events,
    stopped: r.stopped,
    facts,
    measurements: {
      ...stats,
      gpuP95ms: measured.length ? p95(measured) : null,
      missing: Object.fromEntries(
        [...new Set(missing)].map((x) => [x, missing.filter((s) => s === x).length]),
      ),
    },
    sha256: {
      report: digest(read('.json')),
      trace: digest(read('-frames.json')),
      gates: digest(read('-gates.json')),
      images,
    },
  }
})
assert.deepEqual(samples[0].actions, samples[1].actions)
for (const name of ['retreat', 'reach', 'grip', 'sample', 'drop', 'handoff'])
  assert.deepEqual(samples[0].facts[name], samples[1].facts[name])
console.log(JSON.stringify(samples, null, 2))
