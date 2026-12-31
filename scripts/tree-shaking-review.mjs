// Recount a finished round offline using only built-in modules. No engine,
// esbuild, Playwright or timers are invoked during the independent checks.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const read = (path) => JSON.parse(readFileSync(path))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const label = process.argv[2]
assert(/^(A|B[1-4])$/.test(label))
const base = 'artifacts/tree-shaking/measure'
const round = join(base, label)
const { status, results, operationBudgetsMet } = read(join(round, 'summary.json'))
assert.deepEqual(
  status,
  read(join(base, 'history.json')).find((row) => row.label === label),
)
const environment = read(join(round, 'environment.json'))
for (const [file, field] of [
  ['documents.json', 'documents'],
  ['inputs.js', 'schema'],
])
  assert.equal(digest(readFileSync(join(round, file))), environment[field])
const order = ['ABC', 'BCA', 'CAB', 'ABC', 'BCA']
assert.deepEqual(environment.sequence, order)
assert.deepEqual(environment.input, [0, Math.PI / 2, 3, -1])
const gates = {}
let checked = 0,
  samples = 0

function distribution({ raw, zeros, p95, n }, resolution) {
  assert.equal(raw.length, 1000)
  assert(raw.every((x) => Number.isFinite(x) && x >= 0))
  assert.equal(zeros, raw.filter((x) => x === 0).length)
  assert.equal(p95, [...raw].sort((a, b) => a - b)[949])
  samples += raw.length
  return !zeros && p95 * n >= 2 * resolution
}

function inspect(folder, variant, platform, fixture) {
  const file = (name) => read(join(folder, name + '.json'))
  const record = file('compile')
  const js = readFileSync(join(folder, 'app.mjs'))
  const outputs = Object.values(file('metafile').outputs)
  assert.equal(outputs.length, 1)
  assert.equal(outputs[0].bytes, js.length)
  assert.deepEqual(outputs[0].imports, [])
  assert.equal(record.variant, variant)
  assert.equal(record.bytes, js.length)
  assert.equal(record.gzip9, gzipSync(js, { level: 9 }).length)
  assert.equal(record.hash, digest(js))
  const built = file('build')
  assert.deepEqual(built.external, [])
  assert.deepEqual(built.assets, [])
  assert(built.artifact.initial)
  assert.equal(built.artifact.hash, record.hash)
  assert.equal(built.artifact.bytes, js.length)
  assert.equal(built.artifact.gzip9, record.gzip9)
  assert.deepEqual(
    built.artifact.inputs,
    Object.fromEntries(Object.entries(outputs[0].inputs).map(([k, v]) => [k, v.bytesInOutput])),
  )
  const ms = Object.values(record.phases)
  assert(ms.every((n) => n >= 0))
  assert(Math.abs(record.buildMs - ms.reduce((a, b) => a + b)) < 1e-8)
  if (variant !== 'A') {
    const report = file('verified')
    const { digest: signature, ...body } = report
    assert.equal(signature, 'sha256:' + digest(JSON.stringify(body)))
    assert.equal(report.status, 'verified')
    assert.deepEqual(report.unknown, [])
    assert.equal(report.digest, record.reportDigest)
    assert.equal(report.fingerprint, record.plan)
    assert.equal(report.target.mode, variant === 'B' ? 'full' : 'selected')
    assert.equal(report.target.platform, platform)
    assert.deepEqual(report.artifacts.files, [built.artifact])
    assert.equal(report.artifacts.js, record.bytes)
    assert.equal(report.artifacts.gzip9, record.gzip9)
    assert.deepEqual(report.artifacts.external, [])
    assert.deepEqual(report.artifacts.assets, [])
    assert.equal(
      report.removed.length,
      variant === 'B' ? 0 : fixture === 'vector' ? 148 : fixture === 'both' ? 147 : 149,
    )
  }
  const page = file('evaluate')
  assert.equal(record.first, page.first)
  assert.equal(record.nativeP95, page.individual.p95)
  assert.equal(record.nativeZeros, page.individual.zeros)
  assert.equal(distribution(page.individual, page.resolution), page.enough)
  if (record.batch > 1) {
    assert.equal(page.grouped.n, record.batch)
    distribution(page.grouped, page.resolution)
    assert.equal(record.batchP95, page.grouped.p95)
  }
  const checksum = (data, n) => {
    const sum = environment.input.reduce(
      (s, t) => s + (fixture === 'vector' ? Math.hypot(t, 4) : 2 * Math.sin(t)),
      0,
    )
    assert.equal(data.count, n)
    assert(Math.abs(data.checksum - (sum * n) / 4) < n * 1e-8)
  }
  checksum(page, 1100 * (1 + (page.grouped?.n ?? 0)))
  const timed = platform === 'node' ? page : file('trace')
  if (platform === 'browser') {
    assert.equal(timed.chrome, page.chrome)
    checksum(timed, 1100)
    const marks = timed.microseconds
    assert.equal(marks.length, 4000)
    assert(marks.every((t, i) => Number.isSafeInteger(t) && (!i || t >= marks[i - 1])))
    for (let i = 0; i < 2000; i++)
      assert.equal(
        (marks[i * 2 + 1] - marks[i * 2]) / 1000,
        (i < 1000 ? timed.empty : timed.individual).raw[i % 1000],
      )
    distribution(timed.empty, timed.resolution)
    const valid =
      distribution(timed.individual, timed.resolution) && timed.individual.p95 > timed.empty.p95
    assert.equal(valid, timed.enough)
  }
  assert.equal(timed.individual.n, 1)
  assert.equal(record.p95, timed.individual.p95)
  assert.equal(record.enough, timed.enough)
  if (variant === 'C' && fixture === 'sine') {
    for (const [name, contribution] of Object.entries(outputs[0].inputs)) {
      if (contribution.bytesInOutput > 0)
        assert(!/\/(mesh|surface|curve|geometry|modifier-mesh|kernels)[.\/-]/.test(name), name)
    }
  }
  checked++
  return record
}

for (const platform of ['node', 'browser']) {
  for (const fixture of ['sine', 'vector']) {
    const key = platform + '.' + fixture
    const group = results[key]
    const runs = order.flatMap((line, i) =>
      Array.from(line, (variant) =>
        inspect(join(round, platform, fixture, i + 1 + variant), variant, platform, fixture),
      ),
    )
    assert.deepEqual(runs, group.samples)
    const values = {}
    for (const v of 'ABC') {
      const matches = runs.filter((r) => r.variant === v)
      assert.equal(matches.length, 5)
      assert(matches.every((s) => s.batch === group.batch))
      for (const name of ['hash', 'plan', 'reportDigest'])
        assert.equal(new Set(matches.map((s) => s[name])).size, 1)
      gates[key + '.' + v + '.reproducible'] = 1
      const result = (values[v] = {})
      for (const [metric, range] of Object.entries(group.cohorts[v].metrics)) {
        const sorted = matches.map((s) => s[metric]).sort((a, b) => a - b)
        assert.deepEqual(range, { min: sorted[0], median: sorted[2], max: sorted[4] })
        result[metric] = sorted[2]
      }
    }
    const { A, B, C } = values
    if (fixture === 'sine') {
      gates[key + '.forbidden'] = 1
      for (const m of ['bytes', 'gzip9']) {
        gates[key + '.' + m + '.A'] = C[m] / A[m]
        gates[key + '.' + m + '.B'] = C[m] / B[m] / 0.9
      }
    }
    for (const [m, max] of Object.entries({ buildMs: 1.2, first: 1.1, p95: 1.1 })) {
      const enough = m !== 'p95' || runs.filter((s) => s.variant !== 'B').every((s) => s.enough)
      gates[key + '.' + m] = enough ? C[m] / A[m] / max : null
    }
  }
  const revisions = ['height', 'both', 'height'].map((fixture, i) =>
    inspect(join(round, platform, 'revision-' + i), 'C', platform, fixture),
  )
  assert.deepEqual(revisions, results[platform + '.revisions'])
  const [before, withVector, restored] = revisions
  for (const k of ['hash', 'plan', 'reportDigest', 'bytes', 'gzip9']) {
    assert.equal(before[k], restored[k])
    assert.notEqual(before[k], withVector[k])
  }
  gates[platform + '.restore'] = 1
}
assert.deepEqual(gates, status.gates)
const missed = Object.entries(gates).filter(([, v]) => v === null || v > 1)
assert.equal(missed.length === 0, operationBudgetsMet)
console.log(JSON.stringify({ label, checked, samples, operationBudgetsMet, missed }, null, 2))
