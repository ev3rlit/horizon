// Offline audit of the archived 04 inputs. No engine, benchmark or comparator imports.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { PNG } from 'pngjs'

const root = process.argv[2] ?? 'artifacts/execution-04/evidence'
const review = process.argv[3] && relative(root, process.argv[3])
const raw = (file) => JSON.parse(readFileSync(join(root, file)))
const report = JSON.parse(readFileSync('docs/features/execution/measurements/readings.json'))
const result = { cpu: {}, day: {}, quality: {}, probe64: {} }
const range = (n) => Array.from({ length: n }, (_, i) => i)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const ranks = ['p50', 'p95', 'p99']
const stages = ['before', 'after']
const frames = [0, 125000, 140000, 160000, 175000, 500000]
const parts = [0, 1, 2, 3, 0, 1]
const completed = [1, 1, 1, 1, 5, 5]

// The published file rounds continuous values to ten significant digits.
function compare(calculated, recorded, label) {
  if (calculated && typeof calculated === 'object') {
    if (Array.isArray(calculated)) assert.equal(recorded?.length, calculated.length, label)
    for (const [k, v] of Object.entries(calculated)) compare(v, recorded?.[k], label + '.' + k)
  } else if (typeof calculated === 'number' && !Number.isInteger(calculated)) {
    assert(
      Number.isFinite(recorded) &&
        Math.abs(calculated - recorded) <= 1e-9 * Math.max(1, Math.abs(calculated)),
      label + ' ' + calculated + ' vs ' + recorded,
    )
  } else assert.equal(recorded, calculated, label)
}

function quantiles(samples) {
  if (!samples.length) return null
  assert(samples.every((v) => Number.isFinite(v) && v >= 0))
  const sorted = samples.toSorted((a, b) => a - b)
  const n = sorted.length
  const at = (p) => sorted[Math.ceil((n * p) / 100) - 1]
  return { n, p50: at(50), p95: at(95), p99: at(99) }
}

function median8(xs) {
  assert.equal(xs.length, 8)
  const sorted = xs.toSorted((a, b) => a - b)
  return (sorted[3] + sorted[4]) / 2
}

function cpuRun(file, mode) {
  const x = raw(file)
  assert.equal(x.kind, mode, file)
  assert.equal(x.warmup, { cpu: 30, budget: 120, deadline: 120, mock: 1 }[mode], file)
  if (mode === 'mock') {
    assert.equal(x.runs.length, 7)
    for (const run of x.runs) {
      assert.equal(run.commands, 4716, file)
      schedule(run.sequence, 4)
    }
    const runs = x.runs.slice(1)
    return {
      first: quantiles(runs.map((r) => r.sequence[0].submitMs)),
      later: quantiles(runs.flatMap((r) => r.sequence.slice(1).map((f) => f.submitMs))),
    }
  }
  assert.deepEqual(x.tape, { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 })
  assert.deepEqual(x.frames, frames)
  compare(
    { physics: 60, combat: 30, ai: 5, contacts: 2, attacks: 1, x: 118, drift: 1.5 },
    x.last.state,
    file,
  )
  const { history, one } = x.retention
  assert.equal(history.length, 60)
  assert.deepEqual(history.at(-1), one)
  for (const h of history) assert.equal(sum(h.slots), h.total)
  const peak = Object.fromEntries(
    ['total', 'bytes', 'stateBytes'].map((k) => [k, Math.max(...history.map((h) => h[k]))]),
  )
  const s = x.samples
  if (mode === 'cpu') {
    assert.deepEqual(x.fixture, { perViewBytes: [5136, 5136], parts, completed, evaluations: 61 })
    for (const i of range(160)) {
      const online = sum(range(6).map((t) => s['online' + t][i]))
      compare(online, s.online[i], file)
      compare(online + s.first[i] + sum(s.draw.slice(5 * i, 5 * i + 5)), s.onlineAndDraw[i], file)
    }
  }
  const run = { peak }
  for (const [name, samples] of Object.entries(s)) {
    assert.equal(
      samples.length,
      mode === 'cpu' ? (name === 'draw' ? 800 : 160) : 1600,
      file + ' ' + name,
    )
    run[name] = quantiles(samples)
  }
  return run
}

assert.equal(Object.keys(report.cpu).length, 17)
const experiments = { ...report.cpu }
if (review) {
  experiments.verified = {
    ...raw(join(review, 'cpu/comparison.json')),
    mode: 'cpu',
    target: 'onlineAndDraw',
  }
}
for (const [id, entry] of Object.entries(experiments)) {
  const prefix = id === 'verified' ? join(review, 'cpu', id) : id
  const pairs = range(8).map((i) =>
    stages.map((phase) => cpuRun(prefix + '-' + (i + 1) + '-' + phase + '.json', entry.mode)),
  )
  const target = entry.target
  const pairedTarget = pairs.map((pair) => pair.map((r) => ranks.map((k) => r[target][k])))
  const checked = {}
  if (id !== 'verified') {
    checked.pairedTarget = pairedTarget
    checked.warmup = { cpu: 30, budget: 120, deadline: 120, mock: 1 }[entry.mode]
  }
  for (const name of Object.keys(entry).filter((name) => entry[name]?.before?.n)) {
    const values = pairs.map((pair) => pair.map((r) => r[name]))
    const improvement = median8(values.map(([a, b]) => 100 * (1 - b.p50 / a.p50)))
    const wins = values.filter(([a, b]) => b.p50 < a.p50).length
    const slower = values.filter(([a, b]) => b.p95 > a.p95 * 1.1).length
    const metric = {
      improvement,
      wins,
      slower,
      speedThreshold: improvement >= 5 && wins >= 7 && slower < 2,
    }
    stages.forEach((phase, i) => {
      metric[phase] = { n: values[0][i].n }
      for (const k of ranks) metric[phase][k] = median8(values.map((pair) => pair[i][k]))
    })
    checked[name] = metric
  }
  if (entry.mode !== 'mock') {
    const [before, after] = pairs[0].map((x) => x.peak)
    for (const pair of pairs)
      assert.deepEqual(
        pair.map((x) => x.peak),
        [before, after],
      )
    checked.peak = { before, after }
    if (checked.budget1)
      checked.peak.memoryThreshold =
        after.total * 2 <= before.total &&
        after.bytes * 2 <= before.bytes &&
        checked.budget1.improvement >= -5 &&
        checked.budget1.slower < 2
  }
  compare(checked, entry, id)
  const badPairs = pairedTarget.flatMap(([[, a], [, b]], i) => (b > 1.1 * a ? [i + 1] : []))
  result.cpu[id] = { target, ...checked[target], badPairs, peak: checked.peak, budget1: checked.budget1 }
}

function checkInput(f, seq) {
  const through = Math.round((seq * 1e6) / 60)
  const drift = (2 * through + 2 * Math.max(0, through - 250000)) / 1e6
  const m = Math.max(0, drift - 0.2)
  const elevation = (17 * Math.PI) / 180 + 0.02 * m
  const azimuth = (97 * Math.PI) / 180
  const direction = [
    Math.sin(azimuth) * Math.cos(elevation),
    -Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation),
  ]
  compare(
    {
      seq,
      through,
      tick: 2 * seq,
      revision: 1 + 2 * seq,
      drift,
      position: [1.5 + 0.2 * m, 2.041908541958372, 12.5],
      direction,
    },
    f,
    'frame ' + seq,
  )
}

// Reconstruct the input visible to the camera from dispatched portions alone.
function schedule(sequence, count) {
  assert.equal(sequence.length, 31)
  const completion = []
  let pending = 0,
    start,
    done,
    published
  const age = sequence.map((f, seq) => {
    checkInput(f, seq)
    assert(seq ? [0, 1].includes(f.sky.parts) : f.sky.parts === count)
    if (!pending) start = seq
    pending += f.sky.parts
    if (pending === count) {
      completion.push([start, seq])
      done = seq
      published = start
      pending = 0
    }
    assert(pending < count)
    compare(
      { sky: { part: pending, completed: done }, published, age: seq - published },
      f,
      'sky ' + seq,
    )
    return seq - published
  })
  const windLag = completion.find(([input]) => input >= 15)[1] - 15
  return { age, stats: { completion, windLag, maxAge: Math.max(...age), age: quantiles(age) } }
}

const captures = new Map()
function device(file, current = false) {
  const {
    data: { config, runs, summary: recorded },
    adapter,
    api,
    browser,
  } = raw(file)
  assert.equal(adapter.adapter.fallback, false)
  assert.match(adapter.adapter.name, /Apple M1 Max/)
  assert.equal(browser, '159.0.8154.113')
  const capture = schedule(runs.at(-1).sequence, config.parts)
  captures.set(file, { ...capture, config, api })
  if (file.startsWith('unitCheck-')) {
    assert.deepEqual(
      runs.map((r) => r.role),
      ['capture'],
    )
    return
  }
  assert.deepEqual(
    runs.map((r) => r.role),
    ['warmup', 'measure', 'measure', 'measure', 'measure', 'capture'],
  )
  const legacy = /^(before|recheckOld)-/.test(file)
  let serial = 0
  for (const run of runs) {
    assert.deepEqual(schedule(run.sequence, config.parts), capture, file)
    compare({ buffers: 0, textures: 0 }, run.released, file)
    if (legacy) serial = 0
    for (const f of run.sequence) {
      for (const n of f.submissions) assert.equal(n, ++serial, file)
      assert.equal(f.submissions.length, config.views)
      if (f.timed !== null) {
        assert.equal(f.timed, serial, file)
        if ('observed' in f) assert.equal(f.observed, serial, file)
      } else assert.equal(f.lastGpu, null, file)
      if (f.lastGpu !== null) assert(f.lastGpu > 0 && f.lastGpu <= f.idleMs + 0.35, file)
      assert.equal(f.gpu, config.views === 1 ? f.lastGpu : null, file)
      assert(f.idleMs >= f.submitMs, file)
      if (run.role === 'capture') serial += config.views
    }
  }
  const summary = {}
  const measured = runs.slice(1, -1).flatMap((r) => r.sequence)
  for (const phase of ['first', 'later']) {
    const selected = measured.filter((f) => (phase === 'first') === (f.seq === 0))
    for (const k of ['submitMs', 'idleMs', 'gpu', 'lastGpu', 'simulationMs', 'upload']) {
      summary[phase + '.' + k] = quantiles(selected.map((f) => f[k]).filter((t) => t !== null))
    }
  }
  const id = file.slice(0, -5)
  const passes = Object.groupBy(
    measured.flatMap((f) => (f.seq && f.gpu !== null ? f.passes : [])),
    ([name]) => name,
  )
  const ranked = Object.entries(passes).map(([name, list]) => [
    name,
    quantiles(list.map(([, ms]) => ms)),
  ])
  const topPasses = Object.fromEntries(ranked.sort((a, b) => b[1].p50 - a[1].p50).slice(0, 3))
  if (current) {
    for (const [name, stats] of Object.entries(summary)) {
      assert.deepEqual(stats, recorded[name] ?? null, id + ' ' + name)
    }
  } else {
    assert.deepEqual(Object.keys(topPasses), Object.keys(report.day[id].topPasses))
    compare(
      {
        config,
        summary,
        topPasses,
        readyMs: runs.map((r) => r.readyMs),
        memory: measured.at(-1).memory,
      },
      report.day[id],
      id,
    )
  }
  result.day[id] = {
    legacy,
    submit: summary['later.submitMs'],
    idle: summary['later.idleMs'],
    gpu: summary['later.gpu'],
    lastGpu: summary['later.lastGpu'],
    missing: 120 - (summary['later.gpu']?.n ?? 0),
  }
}

assert.equal(Object.keys(report.day).length, 30)
for (const id of Object.keys(report.day)) device(id + '.json')
const diagnostics = raw('diagnose-webgl2.json').stats.diagnostics
const ready = diagnostics.filter(([event]) => event === 'ready')
const excess = diagnostics
  .filter(([event]) => event === 'evaluate')
  .map(([, id, , wall, , times], i) => {
    assert.equal(id, 2 * i + 1)
    return sum(times) / 1e6 - wall
  })
assert(excess.every((ms) => ms > 0.35))
compare(
  {
    ready: ready.length,
    disjoint: ready.filter(([, d]) => d).length,
    published: diagnostics.filter(([event]) => event === 'publish').length,
    reportedMinusWallMs: excess,
  },
  report.timerDiagnosis,
  'diagnostics',
)
result.excessMs = quantiles(excess)

for (const api of ['webgpu', 'webgl2']) {
  // Only the first values, counts and reported maxima survive in these small readbacks.
  const field = raw('field-' + api + '.json').data
  const sky = raw('sky-before-' + api + '.json').data
  assert.deepEqual(field, raw('after-' + api + '-field.json').data)
  assert.deepEqual(sky, raw('after-' + api + '-sky.json').data)
  compare({ field, sky }, report.probes[api], api)
  assert.deepEqual(
    field.map((f) => f.cpu),
    [0.2, 0.8],
  )
  for (const { cpu, pixels } of field) {
    assert.equal(pixels.count, 16)
    assert.equal(pixels.first, Math.fround(cpu))
    assert(Math.abs(pixels.first - cpu) <= pixels.error && pixels.error <= 1e-6)
  }
  assert.equal(sky.evaluations, 61)
  assert.equal(sky.frames.length, 6)
  sky.frames.forEach((f, i) => {
    compare(
      {
        seq: i,
        through: frames[i],
        tick: [0, 15, 16, 19, 21, 60][i],
        part: parts[i],
        completed: completed[i],
      },
      f,
      api,
    )
    assert.equal(f.outputs.length, 2)
    assert.deepEqual(f.outputs[0], f.outputs[1])
    const { soil, color } = f.outputs[0]
    assert(soil.count === 4 && soil.error >= 0 && soil.error <= 1e-6)
    assert(color.count === 1024 && color.error >= 0 && color.error <= 1 / 255)
  })
  for (const run of ['after', 'repeat']) {
    const id = run + '-' + api
    const a = result.day[id + '-whole30'].idle
    const b = result.day[id + '-probe64'].idle
    const improvement = 100 * (1 - b.p50 / a.p50)
    result.probe64[id] = { improvement, speedThreshold: improvement >= 5 && b.p95 <= 1.1 * a.p95 }
  }
}

// Decode original frames, not production diffs. The published stereo measurements use the left eye.
function images(meta) {
  const { file } = meta
  if (!captures.has(file)) device(file)
  const capture = captures.get(file)
  const { config, api, stats } = capture
  if (!capture.rgb) {
    const hash = createHash('sha256')
    capture.rgb = range(31).map((i) => {
      const { data, width, height } = PNG.sync.read(
        readFileSync(join(root, file + '.frames', i + '.png')),
      )
      assert.equal(width, config.width)
      assert.equal(height, config.height)
      hash.update(data)
      if (config.views === 2) {
        const right = PNG.sync.read(readFileSync(join(root, file + '.frames', i + '.right.png')))
        assert.equal(right.width, width)
        assert.equal(right.height, height)
        assert(
          right.data.some((v, j) => j % 4 !== 3 && v !== data[j]),
          file + ' identical eyes',
        )
      }
      const rgb = Buffer.alloc(width * height * 3)
      for (let p = 0, j = 0; p < data.length; p += 4) {
        rgb[j++] = data[p]
        rgb[j++] = data[p + 1]
        rgb[j++] = data[p + 2]
      }
      assert(
        rgb.some((x) => x !== rgb[0]),
        file + ' blank',
      )
      return rgb
    })
    stats.sha256 = hash.digest('hex')
  }
  compare({ ...stats, api }, meta, file)
  return capture
}

function histogram(h) {
  const n = sum(h)
  const tail = (k) => sum(h.subarray(k + 1))
  let accumulated = 0
  const p99 = h.findIndex((freq) => (accumulated += freq) >= Math.ceil(0.99 * n))
  return {
    n,
    mean: h.reduce((total, freq, e) => total + freq * e, 0) / n,
    p99,
    max: h.findLastIndex(Boolean),
    changed: tail(0),
    aboveOne: tail(1),
    aboveEight: tail(8),
    above32: tail(32),
  }
}

function differences(a, b) {
  const all = new Uint32Array(256)
  const still = new Uint32Array(256)
  const motion = new Uint32Array(511)
  let peak = { frame: 0, x: 0, y: 0, channel: 0, error: 0 }
  for (let frame = 0; frame < 31; frame++) {
    const ar = a.rgb[frame],
      br = b.rgb[frame]
    const ap = a.rgb[frame - 1],
      bp = b.rgb[frame - 1]
    for (let i = 0; i < ar.length; i++) {
      const delta = ar[i] - br[i]
      const error = Math.abs(delta)
      all[error]++
      if (frame <= 6) still[error]++
      else motion[Math.abs(delta - (ap[i] - bp[i]))]++
      if (error > peak.error) {
        const pixel = Math.floor(i / 3)
        peak = {
          frame,
          x: pixel % a.config.width,
          y: Math.floor(pixel / a.config.width),
          channel: i % 3,
          error,
        }
      }
    }
  }
  return { all: histogram(all), still: histogram(still), motion: histogram(motion), peak }
}

assert.equal(Object.keys(report.quality).length, 41)
for (const [id, entry] of Object.entries(report.quality)) {
  const a = images(entry.reference)
  const b = images(entry.candidate)
  assert.equal(a.config.width, b.config.width)
  assert.equal(a.config.height, b.config.height)
  const { all, still, motion, peak } = differences(a, b)
  const sameSchedule = a.age.every((v, i) => b.age[i] === v)
  const maxExtraAge = Math.max(...a.age.map((v, i) => b.age[i] - v))
  const worst = Math.max(still.mean, motion.mean)
  let pass = null
  if (a.api === b.api) {
    if (entry.mode === 'settings') {
      compare({ hz: 60, parts: 1 }, a.config, id)
      pass = worst <= 1 && maxExtraAge <= 1 && b.stats.windLag - a.stats.windLag <= 1
    } else {
      assert.equal(entry.mode, 'code')
      assert.deepEqual(a.config, b.config)
      pass = sameSchedule && worst <= 0.25 && all.p99 <= 1
    }
  } else {
    assert.equal(entry.mode, 'api')
    assert.deepEqual(a.config, b.config)
  }
  compare({ pass, sameSchedule, maxExtraAge, still, motion, all, peak }, entry.summary, id)
  result.quality[id] = {
    pass,
    still: still.mean,
    motion: motion.mean,
    mean: all.mean,
    p99: all.p99,
    max: all.max,
    changed: all.changed,
    maxExtraAge,
    windLag: b.stats.windLag,
  }
}
// Optional 05 run. Replay both archived revisions and require the same schedule,
// commands, checkpoint trace and uncompressed RGBA data at the default settings.
if (review) {
  const read = (file) => raw(join(review, file + '.json'))
  const trace = (run) => run.sequence.map(({ submitMs, idleMs, simulationMs, ...frame }) => frame)
  for (const phase of [...stages, 'verified']) {
    assert.deepEqual(read(phase + '-checkpoint'), raw('checkpoint-before.json'))
    assert.deepEqual(read(phase + '-record'), raw('record-before.json'))
    for (const variant of ['mock', 'fallback']) {
      const reference = read('before-' + variant).runs[0]
      const { compute, runs } = read(phase + '-' + variant)
      assert.equal(compute, variant === 'mock')
      assert.equal(runs.length, 2)
      for (const run of runs) {
        assert.equal(run.commands, compute ? 4716 : 4275)
        schedule(run.sequence, 4)
        assert.deepEqual(trace(run), trace(reference))
      }
    }
  }
  result.verified = {}
  const base = report.quality['diff-api-base']
  for (const meta of [base.reference, base.candidate]) {
    const api = meta.api
    for (const name of ['field', 'sky']) {
      assert.deepEqual(read(api + '-' + name).data, raw('after-' + api + '-' + name + '.json').data)
    }
    const { data } = read(api + '-cells')
    assert.equal(data.samples, 16)
    const errors = {}
    for (const name of ['nearest', 'next', 'edge']) {
      const { expected, actual } = data[name]
      assert.equal(actual.length, 16)
      const deviations = actual.flatMap((row, i) => {
        assert.equal(row.length, 4)
        return row.map((v, j) => Math.abs(v - expected[i][j]))
      })
      errors[name] = Math.max(...deviations)
      assert(errors[name] <= 1e-5, api + ' ' + name)
    }
    const file = join(review, api + '-base.json')
    device(file, true)
    const fresh = images({ ...meta, file })
    const original = images(meta)
    assert.deepEqual(fresh.config, original.config)
    assert.deepEqual(fresh.age, original.age)
    const { all, still, motion } = differences(original, fresh)
    assert.equal(all.changed, 0)
    result.verified[api] = { errors, all, still, motion, ...fresh.stats }
  }
}
console.log(JSON.stringify(result, null, 2))
