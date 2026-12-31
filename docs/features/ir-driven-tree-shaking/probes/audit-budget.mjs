// Offline cross-check of 04 evidence and the independent 05 run.
// No engine, runner or bundler imports.
// Run from the repository root with the preserved artifacts/tree-shaking tree.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const root = process.argv[2] ?? 'artifacts/tree-shaking'
const final = process.argv[3] === '05'
const measurements = final ? root + '/05/measure' : root + '/measure'
const json = (file) => JSON.parse(readFileSync(file + '.json'))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const base = root + '/04/P0-source/examples/giraffe-spin/'
const reference = readFileSync(base + 'index.html', 'utf8')
const [before, after] = readFileSync(base + 'shell.html', 'utf8').split('/*GAME*/')
const count = { rows: 0, samples: 0, traces: 0, reports: 0, html: 0, packs: 0 }
const compressed = new Map()

// This CSV contains only unquoted identifiers, numbers and hashes. Match the
// complete set of expected trial keys, including all source controls.
const csvName = final ? '../validation.csv' : '../observations.csv'
const [header, ...lines] = readFileSync(new URL(csvName, import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
const columns = header.split(',').slice(5)
assert.equal(new Set(columns).size, 23)
const csv = new Map(
  lines.map((line) => {
    const cells = line.split(',')
    assert.equal(cells.length, columns.length + 5)
    return [cells.slice(0, 5).join('/'), cells.slice(5)]
  }),
)
assert.equal(csv.size, lines.length)
function compare(key, row) {
  const cells = csv.get(key)
  assert(cells, key)
  for (const [i, field] of columns.entries()) {
    const value = row[field]
    const cell = cells[i]
    if (typeof value === 'number') {
      // Published timings have ten fractional digits at most.
      assert(cell && Math.abs(value - Number(cell)) <= 5.1e-11, key + ' ' + field)
    } else {
      const expected = typeof value === 'boolean' ? (value ? 'True' : 'False') : (value ?? '')
      assert.equal(cell, expected, key + ' ' + field)
    }
  }
  csv.delete(key)
  count.rows++
}

function quantile(sample) {
  const { raw } = sample
  assert.equal(raw.length, 1000)
  assert(raw.every((x) => x >= 0 && Number.isFinite(x)))
  assert.equal(raw.filter((x) => x === 0).length, sample.zeros)
  const p95 = raw.toSorted((a, b) => a - b)[949]
  assert.equal(p95, sample.p95)
  count.samples += raw.length
  return p95
}

function timing(dir, record, expression) {
  const native = json(dir + (expression ? '/evaluate' : '/sample'))
  const ticks = expression && native.chrome ? json(dir + '/trace') : native
  if (expression) {
    assert.equal(
      record.buildMs,
      Object.values(record.phases).reduce((a, b) => a + b),
    )
    const inputs = [0, Math.PI / 2, 3, -1]
    const values = inputs.map((t) => (expression === 'vector' ? Math.hypot(t, 4) : 2 * Math.sin(t)))
    for (const measure of new Set([native, ticks])) {
      assert.equal(measure.count, 1100 * (1 + (measure.grouped?.n ?? 0)))
      let checksum = 0
      for (let i = 0; i < measure.count; i++) checksum += values[i % 4]
      assert(Math.abs(checksum - measure.checksum) < 1e-7)
    }
  } else assert.equal(native.count, 1100 * (1 + (native.grouped?.n ?? 0)) + 1)
  if (ticks !== native) {
    const us = ticks.microseconds
    assert.equal(us.length, 4000)
    assert(us.every((t, i) => Number.isSafeInteger(t) && (i === 0 || t >= us[i - 1])))
    for (let i = 0; i < 2000; i++) {
      const sample = i < 1000 ? ticks.empty : ticks.individual
      assert.equal(sample.raw[i % 1000], (us[2 * i + 1] - us[2 * i]) / 1000)
    }
    assert.equal(ticks.resolution, 0.001)
    assert.equal(ticks.chrome, native.chrome)
    count.traces++
  }
  const nativeP95 = quantile(native.individual)
  const p95 = ticks === native ? nativeP95 : quantile(ticks.individual)
  const emptyP95 = ticks.empty && quantile(ticks.empty)
  const enough = ticks.individual.zeros === 0 && p95 >= 2 * ticks.resolution && p95 > (emptyP95 ?? 0)
  assert.equal(record.enough, enough)
  assert.equal(record.p95, p95)
  assert.equal(record.first, native.first)
  if (expression) assert(enough)
  return {
    first: native.first,
    timer: ticks.clock ?? 'performance.now',
    p95,
    enough,
    resolution: ticks.resolution,
    nativeP95,
    nativeZeros: native.individual.zeros,
    nativeResolution: native.resolution,
    batch: native.grouped?.n ?? 1,
    batchP95: native.grouped && quantile(native.grouped),
    emptyP95,
  }
}

function inspect(dir, series, fixture, mode, trial, splitVectors) {
  const expression = series === 'operation' || series === 'revision'
  const record = json(dir + (expression ? '/compile' : '/result'))
  const outputs = Object.values(json(dir + '/metafile').outputs)
  assert.equal(outputs.length, 1)
  const [{ imports, bytes, inputs }] = outputs
  assert.deepEqual(imports, [])
  const files = Object.fromEntries(
    Object.entries(inputs)
      .map(([name, x]) => [name, x.bytesInOutput])
      .filter(([, n]) => n > 0),
  )
  const names = Object.keys(files)
  const offline = series === 'giraffe'
  const file = readFileSync(dir + (offline ? '/index.html' : '/app.mjs'))
  const code = offline ? file.toString().slice(before.length, -after.length) : file
  const js = Buffer.byteLength(code)
  const hash = sha(file)
  assert.equal(hash, record.hash)
  // Hash every file. Compress each distinct JS payload only once.
  const key = offline ? sha(code) : hash
  if (!compressed.has(key)) compressed.set(key, gzipSync(code, { level: 9 }).length)
  const gzip9 = compressed.get(key)
  assert.equal(bytes, js)
  assert.equal(record.bytes ?? record.js, js)
  assert.equal(record.gzip9, gzip9)
  assert(record.buildMs > 0)
  const row = { js, gzip9, hash, buildMs: record.buildMs }
  if (offline) {
    assert.equal(file.toString(), reference)
    assert.equal(record.html, file.length)
    count.html++
    return { ...row, ...record.generationMs, html: file.length }
  }
  if (series === 'paths' && mode === 'leaf') {
    if (fixture === 'stance') assert(!names.some((name) => /contact|trajectory/.test(name)))
    if (fixture === 'predict')
      assert.deepEqual(
        names.filter((name) => name !== '<stdin>').sort(),
        ['predict', 'vector'].map((name) => 'node_modules/@everlight/trajectory/dist/' + name + '.js'),
      )
  }
  if ((expression || series === 'game') && mode !== 'A') {
    const { digest, ...report } = json(dir + '/verified')
    assert.equal('sha256:' + sha(JSON.stringify(report)), digest)
    assert.equal(digest, record.reportDigest ?? record.report)
    assert.equal(report.status, 'verified')
    assert.equal(report.target.mode, mode === 'C' ? 'selected' : 'full')
    const a = report.artifacts
    assert.equal(a.files.length, 1)
    assert.equal(a.assets.length + a.external.length + report.unknown.length, 0)
    assert.equal(a.js, js)
    assert.equal(a.gzip9, gzip9)
    assert.equal(a.files[0].hash, series === 'game' ? 'sha256:' + hash : hash)
    assert.deepEqual(
      Object.entries(a.files[0].inputs)
        .filter(([, n]) => n > 0)
        .sort(),
      Object.entries(files).sort(),
    )
    if (expression && mode === 'C') {
      const vector = fixture === 'vector' || (series === 'revision' && trial === 2)
      const ids = report.kept
        .filter((item) => item.provider)
        .map((item) => item.key)
        .sort()
      const expected = fixture === 'vector' ? [] : ['math.sin@1']
      if (vector) expected.push('model_vector_length', 'model_vector_vec2')
      assert.deepEqual(ids, expected)
      const math = names.find((name) => name.endsWith('/spatial/math.js'))
      assert.equal(Boolean(math), vector && !splitVectors)
      if (vector && splitVectors) {
        assert(names.some((name) => name.endsWith('/geometry/vector.js')))
        assert(!names.some((name) => name.endsWith('/geometry/affine.js')))
      }
      row.spatial = files[math] ?? 0
      row.plan = report.fingerprint
      row.report = digest
      if (!vector) assert(!names.some((name) => /surface|mesh|curve/.test(name)))
    }
    count.reports++
  }
  return { ...row, ...record.phases, ...timing(dir, record, expression && fixture) }
}

const metrics = ['js', 'gzip9', 'buildMs', 'first', 'p95']
const paths = ['predict', 'stance', 'loop', 'event', 'dependencies', 'project']
const comparisons = (numerator, denominator, fields = metrics) =>
  Object.fromEntries(fields.map((k) => [k, numerator[k] / denominator[k]]))
const history = json(measurements + '/history')
const baseline = json(root + '/measure/A/environment')
const rounds = {}
const labels = ['A', 'B1']
assert.deepEqual(
  history.map((run) => run.label),
  labels,
)
for (const label of labels) {
  const base = measurements + '/' + label
  const copies = final ? root + (label === 'A' ? '/05' : '/05/' + label) : root + '/04/' + label
  const env = json(base + '/environment')
  assert.equal(env.locks[0], baseline.locks[0])
  assert.deepEqual({ ...env, locks: baseline.locks }, baseline)
  const install = copies + '/installation/'
  const pack = json(install + 'verified')
  assert.equal(env.locks[1], pack.lock)
  assert.equal(sha(readFileSync(install + 'consumer/package-lock.json')), pack.lock)
  assert.equal(pack.files.length, 11)
  for (const item of pack.files) {
    const data = readFileSync(install + item.file)
    assert.equal(sha(data), item.sha256)
    assert.equal(data.length, item.bytes)
    count.packs++
  }
  assert.equal(sha(readFileSync(base + '/documents.json')), env.documents)
  assert.equal(sha(readFileSync(base + '/inputs.js')), env.schema)
  assert.deepEqual(env.input, [0, Math.PI / 2, 3, -1])
  assert.deepEqual(env.sequence, ['ABC', 'BCA', 'CAB', 'ABC', 'BCA'])
  const old = json(copies + '/P0').gait
  const current = json(copies + '/P1')
  const stats = {}
  const gates = {}
  const read = (series, fixture, mode, trial) => {
    const [system, work] = fixture.split('.')
    const folder =
      series === 'operation'
        ? system + '/' + work + '/' + trial + mode
        : series === 'revision'
          ? system + '/revision-' + (trial - 1)
          : 'controls/' + series + '/' + fixture + '/' + trial + mode
    const key = [label, series, fixture, mode, trial].join('/')
    const row = inspect(base + '/' + folder, series, work, mode, trial, final && label !== 'A')
    compare(key, row)
    return row
  }
  function median(series, fixture, mode) {
    const runs = [1, 2, 3, 4, 5].map((i) => read(series, fixture, mode, i))
    for (const field of ['hash', 'spatial', 'plan', 'report'])
      assert.equal(new Set(runs.map((x) => x[field])).size, 1)
    const values = {}
    for (const metric of metrics)
      if (runs[0][metric] !== undefined && (metric !== 'p95' || runs.every((x) => x.enough))) {
        values[metric] = runs.map((x) => x[metric]).sort((a, b) => a - b)[2]
      }
    if (runs[0].spatial !== undefined) values.spatial = runs[0].spatial
    return values
  }
  for (const system of ['node', 'browser']) {
    for (const work of ['sine', 'vector', 'relay']) {
      const name = system + '.' + work
      const [A, B, C] = [...'ABC'].map((mode) =>
        median(work === 'relay' ? 'game' : 'operation', name, mode),
      )
      const ca = comparisons(C, A)
      const cb = comparisons(C, B)
      stats[name] = { A, B, C, ca, cb }
      if (work !== 'relay') {
        for (const mode of 'ABC') gates[name + '.' + mode + '.reproducible'] = 1
        for (const [metric, limit] of Object.entries({ buildMs: 1.2, first: 1.1, p95: 1.1 }))
          gates[name + '.' + metric] = ca[metric] / limit
      }
      if (work === 'sine') {
        for (const metric of ['js', 'gzip9']) {
          const key = name + '.' + (metric === 'js' ? 'bytes' : 'gzip9')
          gates[key + '.A'] = ca[metric]
          gates[key + '.B'] = cb[metric] / 0.9
        }
        gates[name + '.forbidden'] = 1
      }
      const sourceName = system + '.' + (work === 'relay' ? 'game' : work)
      for (const mode of 'ABC') {
        const { js, gzip9 } = read('source', sourceName, mode, 1)
        if (mode === 'C') stats[name].sourceC = { js, gzip9 }
      }
    }
    const revision = system + '.revisions'
    const edits = [1, 2, 3].map((i) => read('revision', revision, 'C', i))
    for (const k of ['hash', 'report', 'plan']) {
      assert.equal(edits[0][k], edits[2][k])
      assert.notEqual(edits[0][k], edits[1][k])
    }
    gates[system + '.restore'] = 1
    stats[revision] = edits.map(({ js, gzip9, spatial, hash }) => ({ js, gzip9, spatial, hash }))
    for (const path of paths) {
      const key = system + '.' + path
      const pair = {}
      for (const mode of ['root', 'leaf']) {
        const { js, gzip9 } = median('paths', key, mode)
        assert.equal(js, current[path][mode].js)
        assert.equal(gzip9, current[path][mode].gzip9)
        pair[mode] = { js, gzip9 }
        read('source', key, mode, 1)
      }
      const denominator = { ...pair.root }
      if (path === 'stance')
        for (const k of ['js', 'gzip9']) denominator[k] = Math.min(old[k], denominator[k])
      pair.ratio = comparisons(pair.leaf, denominator, ['js', 'gzip9'])
      if (path === 'stance') assert(Object.values(pair.ratio).every((x) => x <= 0.25))
      stats[key] = pair
    }
  }
  for (const mode of ['selected', 'full']) stats[mode] = median('giraffe', 'offline', mode)
  const ledger = history.find((r) => r.label === label).gates
  assert.deepEqual(Object.keys(gates).sort(), Object.keys(ledger).sort())
  for (const [key, n] of Object.entries(gates)) assert(Math.abs(ledger[key] - n) < 1e-12, key)
  const missed = Object.keys(gates).filter((k) => gates[k] > 1)
  rounds[label] = { stats, missed }
}
assert.equal(csv.size, 0)
if (final) {
  console.log(JSON.stringify({ count, rounds }, null, 2))
  assert.equal(history[1].primary, 'node.vector.buildMs')
  assert.deepEqual(rounds.A.missed, [history[1].primary])
  if (rounds.B1.missed.length) process.exitCode = 1
} else {
  const receipt = json(root + '/04/completion')
  assert.equal(receipt.elapsedMs, receipt.closed - history[0].started)
  assert.equal(receipt.attempts, history.length - 1)
  assert(receipt.elapsedMs <= 7200000 && receipt.attempts <= 4)
  assert.equal(receipt.selected, history.at(-1).label)
  assert.equal(rounds[receipt.selected].missed.length, 0)
  console.log(JSON.stringify({ count, elapsedMs: receipt.elapsedMs, rounds }, null, 2))
}
