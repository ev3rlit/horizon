// Compare a fresh relay series to the frozen 05B1 files, without loading the
// engine, a bundler or either measurement script. All durations are in ms.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const args = process.argv.slice(2)
const staticZod = args.includes('--static-zod')
if (staticZod) args.splice(args.indexOf('--static-zod'), 1)
assert.equal(args.length, 2, 'Pass <trial-folder> <05B1-game-folder> [--static-zod]')
const [trial, baseline] = args.map((path) => realpathSync(path))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const read = (dir, file) => JSON.parse(readFileSync(join(dir, file + '.json')))
function same(path) {
  const bytes = readFileSync(join(trial, path))
  assert(bytes.equals(readFileSync(join(baseline, path))), path + ' changed')
  return bytes
}
const game = JSON.parse(same('game.json'))
assert.equal(game.doc.entities.flatMap((entity) => entity.rules).length, 51)
const phases = ['prepare', 'bundle', 'save', 'verify']
const metrics = ['buildMs', 'first', 'p95']
const report = { trials: 0, chrome: read(baseline, 'browser.relay/1A/result').chrome, limit: 1.2 }
assert(report.chrome)

const zod = (path) => path.startsWith('node_modules/zod/')
const others = (paths) => paths.filter((path) => !zod(path)).sort()
// Imports of the same Zod entry may change syntax and input length. All
// non-Zod edges, output exports and contributing modules must survive.
function stableGraph(graph) {
  const inputs = {}
  for (const name of others(Object.keys(graph.inputs))) {
    const { imports, bytes, ...rest } = graph.inputs[name]
    const edges = imports.filter((dep) => !zod(dep.path))
    inputs[name] = { ...rest, edges, bytes: edges.length === imports.length ? bytes : undefined }
  }
  const outputs = {}
  for (const [name, { inputs: files, bytes, ...rest }] of Object.entries(graph.outputs)) {
    const live = Object.keys(files).filter((path) => files[path].bytesInOutput > 0)
    outputs[name] = { ...rest, live: others(live) }
  }
  return { inputs, outputs }
}
function locales(graph) {
  const files = Object.values(graph.outputs)[0].inputs
  return Object.entries(files).reduce(
    (sum, [name, f]) => sum + (zod(name) && name.includes('/locales/') ? f.bytesInOutput : 0),
    0,
  )
}
function plan({ digest, artifacts, ...fields }) {
  const { zod, ...trace } = artifacts.trace
  return { ...fields, trace }
}

function distribution({ raw, n, p95, zeros, enough }, size, resolution) {
  assert.equal(n, size)
  assert.equal(raw.length, 1000)
  assert(raw.every((t) => Number.isFinite(t) && t > 0))
  assert.equal(zeros, 0)
  assert.equal(p95, raw.toSorted((a, b) => a - b)[949])
  assert(enough && p95 * n >= 2 * resolution)
  return p95
}

function check(platform, mode, index) {
  const path = join(platform + '.relay', index + mode)
  const dir = join(trial, path)
  const prior = join(baseline, path)
  const old = read(prior, 'result')
  const fixed = (file) => same(join(path, file))
  const changed = staticZod && mode !== 'A'
  function artifact(file) {
    if (!changed) return fixed(file)
    const bytes = readFileSync(join(dir, file))
    const first = join(trial, platform + '.relay', '1' + mode, file)
    if (index !== 1) assert(bytes.equals(readFileSync(first)), path + '/' + file + ' not reproducible')
    return bytes
  }
  const bytes = artifact('app.mjs')
  const entry = fixed('deployment.mjs')
  const graph = JSON.parse(artifact('metafile.json'))
  if (changed) {
    const original = read(prior, 'metafile')
    assert.deepEqual(stableGraph(graph), stableGraph(original), path + ' non-Zod graph')
    assert(locales(graph) < locales(original), path + ' Zod locales did not shrink')
  }
  assert.equal(graph.inputs['deployment.mjs'].bytes, entry.length)
  assert.equal(Object.keys(graph.outputs).length, 1)
  const [[name, chunk]] = Object.entries(graph.outputs)
  assert.equal(chunk.bytes, bytes.length)
  assert.equal(chunk.entryPoint, 'deployment.mjs')
  assert.deepEqual(chunk.imports, [])
  const inputs = Object.fromEntries(
    Object.entries(chunk.inputs)
      .filter(([, c]) => c.bytesInOutput > 0)
      .map(([k, c]) => [k, c.bytesInOutput]),
  )
  const files = Object.keys(inputs).filter((k) => k !== 'deployment.mjs')
  assert(files.length && files.every((k) => k.startsWith('node_modules/')))
  if (changed)
    assert.deepEqual(
      files.filter((file) => zod(file) && file.includes('/locales/')),
      ['node_modules/zod/v4/locales/en.js'],
      path + ' unexpected Zod locale',
    )
  const js = bytes.length,
    gzip9 = gzipSync(bytes, { level: 9 }).length
  const build = {
    kind: 'game',
    platform,
    mode,
    js,
    gzip9,
    hash: hash(bytes),
    external: [],
    assets: [],
    files,
  }
  let digest
  if (mode !== 'A') {
    const { digest: signature, ...v } = JSON.parse(artifact('verified.json'))
    if (changed) assert.deepEqual(plan(v), plan(read(prior, 'verified')), path + ' plan')
    digest = 'sha256:' + hash(JSON.stringify(v))
    assert.equal(signature, digest)
    assert.equal(v.status, 'verified')
    assert.equal(v.target.mode, mode === 'B' ? 'full' : 'selected')
    assert.equal(v.target.platform, platform)
    build.providers = mode === 'B' ? 25 : 0
    assert.equal(new Set(v.kept.filter((x) => x.provider).map((x) => x.key)).size, build.providers)
    assert.equal(v.unknown.length + v.artifacts.external.length + v.artifacts.assets.length, 0)
    assert.equal(v.artifacts.js, js)
    assert.equal(v.artifacts.gzip9, gzip9)
    assert.deepEqual(v.artifacts.files, [
      { path: name, initial: true, bytes: js, gzip9, hash: 'sha256:' + build.hash, imports: [], inputs },
    ])
  } else assert(!existsSync(join(dir, 'verified.json')))
  assert.deepEqual(read(dir, 'build'), build)
  const result = read(dir, 'result')
  for (const [key, value] of Object.entries({ ...build, report: digest })) {
    if (!changed || !['js', 'gzip9', 'hash', 'files', 'report'].includes(key))
      assert.deepEqual(old[key], value, key)
    assert.deepEqual(result[key], value, key)
  }
  if (changed) {
    assert.deepEqual(others(old.files), others(files))
    result.locales = { before: locales(read(prior, 'metafile')), after: locales(graph) }
  }
  const sample = read(dir, 'sample')
  const batch = old.batch
  assert.equal(batch, platform === 'browser' ? 2 : 1)
  assert.equal(sample.chrome, platform === 'browser' ? report.chrome : undefined)
  assert.equal(sample.chrome, old.chrome)
  assert.equal(sample.count, 1 + 1100 * (batch === 1 ? 1 : 1 + batch))
  assert(Number.isFinite(sample.first) && sample.first > 0 && sample.resolution > 0)
  assert.equal(Boolean(sample.grouped), batch > 1)
  const p95 = distribution(sample.individual, 1, sample.resolution)
  const batchP95 = batch > 1 ? distribution(sample.grouped, batch, sample.resolution) : undefined
  const { first, resolution, chrome, count } = sample
  for (const [key, value] of Object.entries({
    first,
    resolution,
    chrome,
    count,
    p95,
    batch,
    batchP95,
    zeros: 0,
    enough: true,
  }))
    assert.equal(result[key], value, key)
  for (const data of [result, sample])
    assert(!data.error && !data.errors?.length && !data.frameworkError && !data.frameworkErrors?.length)
  assert(Number.isFinite(result.buildMs) && result.buildMs > 0)
  if (trial !== baseline || result.phases) {
    const times = result.phases
    assert.deepEqual(Object.keys(times).sort(), phases.toSorted())
    assert(phases.every((k) => Number.isFinite(times[k]) && times[k] >= 0))
    assert(times.prepare > 0 && times.bundle > 0 && times.save > 0)
    assert.equal(times.verify === 0, mode === 'A')
    assert(Math.abs(phases.reduce((sum, k) => sum + times[k], 0) - result.buildMs) < 1e-8)
  }
  report.trials++
  return result
}
function range(values) {
  const [min, , median, , max] = values.sort((a, b) => a - b)
  return { min, median, max }
}
for (const platform of ['node', 'browser']) {
  const summary = (report[platform + '.relay'] = {})
  for (const mode of 'ABC') {
    const runs = [1, 2, 3, 4, 5].map((i) => check(platform, mode, i))
    assert.equal(new Set(runs.map((x) => x.hash)).size, 1)
    assert.equal(new Set(runs.map((x) => x.report)).size, 1)
    const { js, gzip9, batch, providers } = runs[0]
    const row = (summary[mode] = { js, gzip9, batch, providers })
    if (staticZod)
      Object.assign(row, { hash: runs[0].hash, report: runs[0].report, locales: runs[0].locales })
    for (const key of metrics) row[key] = range(runs.map((x) => x[key]))
    if (runs[0].phases) for (const key of phases) row[key] = range(runs.map((x) => x.phases[key]))
  }
  summary.ca = Object.fromEntries(metrics.map((k) => [k, summary.C[k].median / summary.A[k].median]))
}
report.passed = report['browser.relay'].ca.buildMs <= report.limit
console.log(JSON.stringify(report, null, 2))
if (!report.passed) process.exitCode = 1
