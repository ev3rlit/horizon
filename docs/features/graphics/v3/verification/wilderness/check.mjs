// Recalculate from individual submissions using only Node. No renderer, Playwright
// or timing code from the benchmark is imported. Optional argument = new capture dir.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const baseline = fileURLToPath(new URL('.', import.meta.url))
const root = process.argv[2] ?? baseline
const read = (name) => JSON.parse(readFileSync(join(root, name + '.json'), 'utf8'))
const gzip = (name, dir = root) => JSON.parse(gunzipSync(readFileSync(join(dir, name + '.json.gz'))))
const round = (x) => Number(x.toFixed(3))
const total = (xs) => xs.reduce((sum, x) => sum + x, 0)
const q = (xs, p) =>
  xs.length ? round(xs.toSorted((a, b) => a - b)[Math.ceil(p * xs.length) - 1]) : null
function verify(rows, summary) {
  const cadence = rows.map((r) => r.ms)
  const gpu = rows.flatMap((r) => (r.gpu === null ? [] : [r.gpu]))
  const candidates = rows.map((r) => r.candidates)
  assert.equal(new Set(rows.map((r) => r.submission)).size, rows.length)
  const measured = {
    frames: rows.length,
    fps: round((1000 * rows.length) / total(cadence)),
    p50: q(cadence, 0.5),
    p95: q(cadence, 0.95),
    p99: q(cadence, 0.99),
    over25: cadence.filter((x) => x > 25).length,
    cpuP95: q(
      rows.map((r) => r.cpu),
      0.95,
    ),
    gpuSamples: gpu.length,
    gpuP50: q(gpu, 0.5),
    gpuP95: q(gpu, 0.95),
    candidates: [Math.min(...candidates), Math.max(...candidates)],
  }
  for (const [key, value] of Object.entries(measured)) assert.deepEqual(value, summary[key], key)
  return measured
}
const old = ['before', 'after', 'initial-webgpu-1080']
function validate(name, api, h, reach, views) {
  const { facts, runs, aggregate } = gzip(name, old.includes(name) ? baseline : root)
  assert.equal(facts.api, api)
  assert.deepEqual(facts.size, [(h * 16) / 9, h])
  assert.equal(facts.reach, reach)
  assert.ok(facts.trees > 100000)
  assert.ok(
    !facts.renderer.isFallbackAdapter && !/swiftshader|llvmpipe/i.test(JSON.stringify(facts.renderer)),
  )
  assert.deepEqual(
    runs.map((r) => r.view),
    views,
  )
  for (const { view, rows, totals, warmup, duration } of runs) {
    assert.equal(warmup, 48)
    assert.equal(
      duration,
      name.startsWith('order-')
        ? 8000
        : name.startsWith('forest-')
          ? 12000
          : name.startsWith('soak-')
            ? 75000
            : view === 6
              ? 15000
              : 3200,
    )
    const ms = total(rows.map((r) => r.ms))
    assert.ok(ms >= duration - 0.01 && ms - rows.at(-1).ms < duration + 0.01)
    for (const [i, r] of rows.entries()) {
      assert.deepEqual(r.renderSize, facts.size)
      assert.equal(r.view, view)
      assert.ok(
        !r.paused && r.wind && r.ms > 0 && r.draws > 0 && r.candidates >= r.crowns && r.crowns > 0,
      )
      assert.ok(Number.isFinite(r.cpu) && r.cpu >= 0)
      assert.ok(r.gpu === null || (Number.isFinite(r.gpu) && r.gpu >= 0 && !r.missing))
      if (i) {
        const prev = rows[i - 1]
        assert.ok(Math.abs(prev.now + prev.ms - r.now) < 0.001)
        assert.equal(r.submission, prev.submission + 1)
      }
    }
    if (view === 6) {
      const a = rows[0].pose,
        b = rows.at(-1).pose
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 420)
      if (name.startsWith('soak-')) {
        assert.ok(b.z - a.z > 2048)
        let length = 0
        for (let j = 1; j < rows.length; j++) {
          const prev = rows[j - 1],
            r = rows[j]
          const step = Math.hypot(r.pose.x - prev.pose.x, r.pose.z - prev.pose.z)
          assert.ok(step < 3.31)
          assert.ok(Math.abs(step - 33 * (r.time - prev.time)) < 0.005)
          length += step
        }
        assert.ok(length > 2430 && length < 2480)
      }
    }
    verify(rows, totals)
  }
  const report = verify(
    runs.flatMap((r) => r.rows),
    aggregate,
  )
  console.log(
    name,
    report.frames,
    report.fps,
    report.p95,
    report.gpuSamples,
    report.gpuP50,
    report.candidates.join('–'),
  )
  return { rows: runs[0].rows, report, facts }
}
console.log('capture frames FPS P95_ms GPU_samples GPU_median_ms candidates')
const coverage = read('coverage')
// The archived byte pairs are the two post-depth masks with no colour filtering.
const names = Object.keys(coverage.layers)
for (const h of [1080, 2160]) {
  const n = (h * h * 16) / 9
  const masks = gunzipSync(readFileSync(join(root, 'masks-' + h + '.bin.gz')))
  assert.equal(masks.length, n * 8)
  let different = 0
  for (let k = 0; k < 8; k++) {
    const counts = Array.from({ length: 4 }, () => new Uint32Array(16))
    for (let i = 0; i < n; i++) {
      const packed = masks[k * n + i],
        a = packed & 15,
        b = packed >> 4
      if (a !== b) different++
      counts[0][a]++
      counts[1][b]++
      if (i >= n / 2) {
        counts[2][a]++
        counts[3][b]++
      }
    }
    for (const [idx, api] of ['webgpu', 'webgl2'].entries()) {
      const actual = coverage.reports.find((r) => r.hardware.api === api && r.hardware.size[1] === h)
        .views[k]
      assert.deepEqual(
        names.map((key) => actual.pixels[key]),
        Array.from(counts[idx]).slice(0, names.length),
      )
      assert.deepEqual(
        names.map((key) => actual.lower[key]),
        Array.from(counts[idx + 2]).slice(0, names.length),
      )
    }
  }
  console.log(h, masks.length, 'pixel pairs;', different, 'different labels')
}
const checks = read('checks')
assert.equal(coverage.reports.length, 4)
assert.equal(new Set(Object.values(coverage.layers)).size, 14)
const artifact = checks[0].bundle
assert.match(artifact, /^[\w-]+\.js$/)
let repeated = 0
assert.equal(checks.length, 4)
let frames = 0,
  traversed = 0
for (const api of ['webgpu', 'webgl2'])
  for (const h of [1080, 2160]) {
    const id = api + '-' + h
    const base = validate('full-' + id, api, h, 2, [1, 2, 3, 4, 5, 7, 8, 6])
    frames += base.report.frames
    const repeat = validate('repeat-' + id, api, h, 2, [1, 2, 3, 4, 5, 7, 8, 6])
    assert.equal(base.facts.bundle, artifact)
    assert.equal(repeat.facts.bundle, artifact)
    assert.equal(base.rows[0].candidates, repeat.rows[0].candidates)
    repeated += repeat.report.frames
    const map = coverage.reports.find(({ hardware: s }) => s.api === api && s.size[1] === h)
    assert.equal(map.hardware.bundle, artifact)
    assert.deepEqual(
      map.views.map((v) => v.id),
      [1, 2, 3, 4, 5, 6, 7, 8],
    )
    for (const { id: view, pixels, lower } of map.views) {
      assert.deepEqual(Object.keys(pixels), Object.keys(coverage.layers))
      assert.deepEqual(Object.keys(lower), Object.keys(pixels))
      assert.equal(total(Object.values(pixels)), h * base.facts.size[0])
      assert.equal(total(Object.values(lower)), (h * base.facts.size[0]) / 2)
      for (const key of Object.keys(pixels))
        assert.ok(
          Number.isSafeInteger(lower[key]) &&
            Number.isSafeInteger(pixels[key]) &&
            lower[key] >= 0 &&
            lower[key] <= pixels[key],
        )
      const grass = total(
        ['detail', 'blades', 'ears', 'tufts', 'forbs', 'bank', 'sward', 'prairie'].map((k) => lower[k]),
      )
      if ([1, 2, 3, 4, 7, 8].includes(view)) assert.ok(grass > total(Object.values(lower)) * 0.25)
      if (view === 5) assert.ok(pixels.wood > 10000 && pixels.relief > 1000)
    }
    const crossing = validate('soak-' + id, api, h, 2, [6])
    traversed += crossing.report.frames
    assert.equal(crossing.facts.bundle, artifact)
    assert.equal(crossing.facts.trees, base.facts.trees)
    const replay = validate('soak-repeat-' + id, api, h, 2, [6])
    assert.equal(replay.facts.bundle, artifact)
    assert.equal(replay.facts.trees, crossing.facts.trees)
    const long = (trial) => trial.rows.filter((r) => r.ms > 25)
    const coincide = long(crossing).filter((p) =>
      long(replay).some((q) => Math.abs(p.time - q.time) <= 0.25),
    )
    const maxMs = (trial) => Math.max(...trial.rows.map((r) => r.ms))
    console.log(
      id,
      'flight max intervals',
      maxMs(crossing),
      maxMs(replay),
      'over 25 ms',
      long(crossing).length,
      long(replay).length,
      'again within 250ms',
      coincide.length,
    )
    traversed += replay.report.frames
    const path = validate('forest-' + id, api, h, 2, [3])
    assert.equal(path.facts.bundle, artifact)
    const eye = path.rows[0].pose
    let length = 0,
      maxLeft = 0
    for (const [k, r] of path.rows.entries()) {
      const dx = r.pose.x - eye.x,
        dz = r.pose.z - eye.z
      maxLeft = Math.max(maxLeft, dz * Math.sin(eye.yaw) - dx * Math.cos(eye.yaw))
      assert.equal(r.pose.height, 1.72)
      if (!k) continue
      const prev = path.rows[k - 1]
      const segment = Math.hypot(r.pose.x - prev.pose.x, r.pose.z - prev.pose.z)
      assert.ok(segment < 0.29)
      length += segment
    }
    assert.ok(maxLeft > 1.6 && maxLeft < 2.4)
    assert.ok(length > 28 && length < 29.5)
    const screen = checks.find((s) => s.api === api && s.size[1] === h)
    assert.equal(screen.bundle, artifact)
    assert.deepEqual(screen.size, base.facts.size)
    assert.equal(screen.trees, base.facts.trees)
    assert.deepEqual(
      screen.shots.map((r) => r.id),
      [1, 2, 3, 4, 5, 6, 7, 8],
    )
    assert.equal(screen.shots[0].instances, base.rows[0].candidates)
    assert.ok(Math.abs(screen.speed - 42) < 0.001)
    assert.equal(screen.strides.length, 13)
    for (let k = 1; k < screen.strides.length; k++) {
      const a = screen.strides[k - 1],
        b = screen.strides[k]
      const rate = Math.hypot(b.x - a.x, b.z - a.z) / (b.time - a.time)
      assert.ok(Math.abs(rate - 42) < 0.001)
    }
    assert.ok(screen.wind.changedPixels > h * h * 0.04 && screen.restore.mae < 0.05)
    let prev = 0
    for (const reach of [1, 2, 4, 8]) {
      const stress = validate('stress-' + id + '-' + reach, api, h, reach, [1])
      assert.equal(stress.facts.bundle, artifact)
      assert.equal(stress.facts.trees, base.facts.trees)
      const row = stress.rows[0]
      assert.deepEqual(row.pose, base.rows[0].pose)
      assert.equal(row.crowns, base.rows[0].crowns)
      assert.ok(row.candidates > prev)
      if (reach === 2) assert.equal(row.candidates, base.rows[0].candidates)
      prev = row.candidates
    }
  }
// Sampled positions use actual animation callbacks and need not be
// identical across machines. Recompute coverage on either side of each line.
let stops = 0
const deltas = []
for (const api of ['webgpu', 'webgl2'])
  for (const h of [1080, 2160]) {
    const traces = gzip('crossings-' + api + '-' + h)
    assert.deepEqual(
      traces.map((t) => t.z),
      [0, 1024, 1963, 2048],
    )
    for (const { z, hardware, crossing, samples } of traces) {
      assert.equal(hardware.api, api)
      assert.equal(hardware.bundle, artifact)
      assert.deepEqual(hardware.size, [(h * 16) / 9, h])
      assert.ok(samples[0].pose.z < z - 6 && samples.at(-1).pose.z >= z + 6)
      assert.equal(
        crossing,
        samples.findIndex((s) => s.pose.z >= z),
      )
      stops += samples.length
      const coverage = []
      for (const [k, { pose, time, pixels, lower }] of samples.entries()) {
        assert.deepEqual(Object.keys(lower), names)
        assert.deepEqual(Object.keys(pixels), names)
        const count = (h * h * 16) / 9
        assert.equal(total(Object.values(pixels)), count)
        assert.equal(total(Object.values(lower)), count / 2)
        for (const name of names)
          assert.ok(Number.isSafeInteger(lower[name]) && lower[name] >= 0 && lower[name] <= pixels[name])
        coverage.push(
          (200 *
            total(
              names.filter((n) => n !== 'sky' && n !== 'relief' && n !== 'mulch').map((n) => lower[n]),
            )) /
            count,
        )
        if (k) {
          const prev = samples[k - 1]
          const step = Math.hypot(pose.x - prev.pose.x, pose.z - prev.pose.z)
          assert.ok(
            pose.z > prev.pose.z && step < 3.31 && Math.abs(step - 33 * (time - prev.time)) < 0.005,
          )
        }
      }
      const steps = coverage.slice(1).map((x, i) => Math.abs(x - coverage[i]))
      deltas.push(steps[crossing - 1])
      console.log(
        api,
        h,
        'z',
        z,
        'frames',
        samples.length,
        'cover',
        round(Math.min(...coverage)),
        round(Math.max(...coverage)),
        'delta pp',
        round(steps[crossing - 1]),
        'max pp',
        round(Math.max(...steps)),
      )
      assert.ok(Math.min(...coverage) > 0)
    }
  }
console.log(
  'Flight stops',
  stops,
  'largest vegetation change across a boundary in percentage points',
  round(Math.max(...deltas)),
)
const exploration = read('explore')
assert.equal(exploration.hardware.bundle, artifact)
assert.equal(exploration.shots.length, 7)
assert.deepEqual(exploration.gallery, ['D21', 'D08', 'D21'])
assert.equal(Math.min(...exploration.shots.map((s) => s.pose.height)), 0.17)
assert.equal(Math.max(...exploration.shots.map((s) => s.pose.height)), 500)
for (const [name, duration] of [
  ['walk', 12],
  ['flight', 15],
  ['forest', 12],
]) {
  const video = read(name)
  assert.deepEqual(video.hardware.size, [1920, 1080])
  assert.equal(video.hardware.api, 'webgpu')
  assert.equal(video.hardware.bundle, artifact)
  assert.ok(Math.abs(video.info.wall - duration) < 1)
  assert.equal(video.views.length, 8)
  assert.ok(video.views.every((s, i) => s.lit > 1e6 && (!i || s.changed > 50000)))
}
validate(old[2], 'webgpu', 1080, 2, [1, 2, 3, 4, 5, 7, 8, 6])
const [before, after] = old.slice(0, 2).map((name) => validate(name, 'webgl2', 2160, 8, [1]))
for (const key of ['trees', 'renderer', 'chrome']) assert.equal(before.facts[key], after.facts[key])
for (const key of ['pose', 'candidates', 'crowns', 'draws'])
  assert.deepEqual(before.rows[0][key], after.rows[0][key])
assert.ok(before.rows[0].triangles > after.rows[0].triangles && before.report.fps < after.report.fps)
// An interleaved experiment needs the previous production bundle, so
// only expect it in the archive, not in a fresh single-build capture.
if (root === baseline) {
  const [a1, b1, b2, a2] = ['a1', 'b1', 'b2', 'a2'].map((key) =>
    validate('order-' + key, 'webgpu', 2160, 2, [3]),
  )
  assert.notEqual(a1.facts.bundle, artifact)
  assert.equal(a1.facts.bundle, a2.facts.bundle)
  assert.equal(b1.facts.bundle, artifact)
  assert.equal(b2.facts.bundle, artifact)
  for (const sample of [a1, b1, b2, a2]) {
    for (const field of ['trees', 'renderer', 'chrome'])
      assert.deepEqual(sample.facts[field], a1.facts[field])
    for (const row of sample.rows)
      for (const field of ['pose', 'draws', 'candidates', 'crowns', 'triangles'])
        assert.deepEqual(row[field], a1.rows[0][field])
  }
  for (const api of ['webgpu', 'webgl2']) {
    const pair = read('compare-' + api + '-2160')
    assert.deepEqual(
      pair.map((r) => r.layers),
      [false, true],
    )
    for (const { layers, hardware, records } of pair) {
      assert.deepEqual(
        hardware.map((h) => h.bundle),
        [a1.facts.bundle, artifact],
      )
      for (const h of hardware) {
        assert.deepEqual(h.size, [3840, 2160])
        assert.equal(h.api, api)
        assert.equal(h.reach, 2)
        assert.equal(h.trees, a1.facts.trees)
      }
      assert.deepEqual(
        records.map((r) => r.id),
        [1, 2, 3, 4, 5, 6, 7, 8],
      )
      for (const r of records) {
        assert.equal(r.pixels, 3840 * 2160)
        for (const counts of [r.candidates, r.triangles]) {
          assert.ok(counts[0] > 0)
          assert.deepEqual(counts, [counts[0], counts[0]])
        }
        assert.ok(r.over3 >= 0 && r.over3 <= r.changed && r.changed <= r.pixels)
        assert.ok(r.peak >= 0 && r.peak <= 255)
        assert.ok(r.mae >= 0 && r.mae < 0.01 && r.over3 < r.pixels / 10000)
        if (r.id === 3) assert.equal(r.candidates[0], a1.rows[0].candidates)
      }
      console.log(
        api,
        layers ? 'surface' : 'color',
        'changed',
        total(records.map((r) => r.changed)),
        'above 3',
        total(records.map((r) => r.over3)),
        'of',
        total(records.map((r) => r.pixels)),
      )
    }
  }
}
const edits = read('editor').rows
assert.deepEqual(
  edits.map((e) => e.field),
  ['blades', 'ears', 'forbs', 'tufts', 'wind', 'blades', 'wind'],
)
assert.deepEqual(
  edits.map((e) => e.view),
  [1, 1, 7, 1, 1, 2, 3],
)
assert.ok(edits.every((e) => e.changed && e.identicalOnRestore && e.previous !== e.value))
console.log(
  'OK',
  frames,
  'default frames,',
  repeated,
  'repeated frames,',
  traversed,
  'continuous flight frames, 16 stress tests, 32 views and coverage maps, 7 manual poses, 4 forest walks, 3 recordings, 7 edits, fixed-layout shadow comparison',
)
