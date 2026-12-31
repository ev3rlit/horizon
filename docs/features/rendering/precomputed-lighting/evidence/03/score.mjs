// One observation: --observation tower --a A.json --b B.json --reference pair.json --out tower.json.
// Optional --v V.json adds a separately attested candidate against both A and B.
// Five reports (same API/build): --summary /path/to/scores. Published layers are RGB f32le, R is a verified native f64 film.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { dirname, join, basename } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { endianness } from 'node:os'
import { parseArgs } from 'node:util'
import * as native from '@everlight/rendering/offline/node'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const matrix = json(new URL('../../fixtures/02/observations.json', import.meta.url))
const spec = json(new URL('../../fixtures/02/cases.json', import.meta.url)).unit
const { values: args } = parseArgs({
  options: Object.fromEntries(
    ['a', 'b', 'v', 'reference', 'observation', 'out', 'summary'].map((k) => [k, { type: 'string' }]),
  ),
})
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const channels = ['emission', 'direct', 'indirect', 'total']
assert.equal(endianness(), 'LE')
function frameCheck(frame, view) {
  assert.deepEqual(frame, {
    sourceKey: view.source[0],
    viewKey: view.stillView[0],
    time: matrix.still.time,
    size: view.size,
  })
}
function raw(path, policy, view) {
  const data = json(path)
  assert.equal(data.schema, 'lighting.layers.1')
  frameCheck(data.frame, view)
  assert.equal(data.policy, policy)
  if (policy === 'V') {
    metrics.validateVirtual(data.execution)
    assert.equal(data.independentClosure, true)
    assert.equal(data.closure?.pass, true, 'Independent RGB closure failed')
  }
  assert(['webgpu', 'webgl2'].includes(data.api) && data.build)
  const film = {}
  for (const name of [...channels, 'surface', 'confidence']) {
    const file = data.files[name]
    assert.equal(file.name, basename(file.name))
    const bytes = readFileSync(join(dirname(path), file.name))
    assert.equal(
      bytes.byteLength,
      view.size[0] * view.size[1] * (name === 'surface' ? 1 : name === 'confidence' ? 4 : 12),
    )
    assert.equal(digest(bytes), file.sha256)
    film[name] =
      name === 'surface' ? bytes : new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  }
  return {
    film,
    api: data.api,
    build: data.build,
    hash: digest(readFileSync(path)),
    completedMs: data.completedMs,
  }
}
function reference(path, view) {
  const data = json(path)
  assert.equal(data.schema, 'lighting.reference.1')
  frameCheck(data.frame, view)
  metrics.verifySamples(data.records, spec.seeds)
  assert.notEqual(data.records[0].key, data.records[1].key)
  assert.notEqual(data.records[0].publication, data.records[1].publication)
  assert.equal(data.records[0].build, data.records[1].build)
  return data.records.map((record) => {
    const folder = join(dirname(path), String(record.seed))
    const manifest = native.verifyFilm(folder)
    assert.equal(manifest.publication, record.publication)
    assert.equal(manifest.key, record.key)
    assert.equal(manifest.delivery, record.delivery)
    assert.deepEqual([manifest.width, manifest.height], view.size)
    assert.equal(record.paths, manifest.width * manifest.height * 256)
    assert([record.newPaths, record.reusedPaths].every((n) => Number.isSafeInteger(n) && n >= 0))
    if (!record.resume) assert.equal(record.reusedPaths, 0)
    assert.equal(record.paths, record.newPaths + record.reusedPaths)
    const load = (name, Type) => {
      const file = manifest.files.find((f) => f.name === name)
      const bytes = readFileSync(join(folder, file.digest + '.bin'))
      assert.equal(digest(bytes), file.digest)
      return new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT)
    }
    assert(load('counts', Uint32Array).every((n) => n === 256))
    return {
      instance: load('instance', Int32Array),
      ...Object.fromEntries(
        channels.map((name) => [name, load(name === 'total' ? 'radiance' : name, Float64Array)]),
      ),
    }
  })
}
function score() {
  const view = matrix.views.find((v) => v.id === args.observation)
  assert(view)
  const a = raw(args.a, 'A', view),
    b = raw(args.b, 'B', view)
  assert.deepEqual([a.api, a.build], [b.api, b.build])
  const candidate = args.v ? raw(args.v, 'V', view) : b
  assert.deepEqual([a.api, a.build], [candidate.api, candidate.build])
  const films = [a.film, candidate.film, ...reference(args.reference, view)]
  const coverage = {
    visible: 0,
    covered: 0,
    mismatchesA: 0,
    mismatchesB: 0,
    ...(args.v && { mismatchesV: 0 }),
    completedMs: candidate.completedMs,
    provenance: 'not measured',
  }
  for (let i = 0; i < films[2].instance.length; i++) {
    const surface = Number(films[2].instance[i] >= 0)
    assert.equal(films[2].instance[i], films[3].instance[i], 'Reference centre rays must agree')
    coverage.visible += surface
    if (a.film.surface[i] !== surface) coverage.mismatchesA++
    if (b.film.surface[i] !== surface) coverage.mismatchesB++
    if (args.v && candidate.film.surface[i] !== surface) coverage.mismatchesV++
    const c = candidate.film.confidence[i]
    assert(c >= 0 && c <= 1)
    if (surface && candidate.film.surface[i] === 1 && c >= 0.8) coverage.covered++
  }
  assert(coverage.visible)
  coverage.ratio = coverage.covered / coverage.visible
  const regions = {}
  for (const [key, region] of Object.entries({ full: [0, 0, ...view.size], ...view.roi })) {
    regions[key] = metrics.compare(view.size, region, films)
    if (args.v) regions[key].hybrid = metrics.compare(view.size, region, [b.film, ...films.slice(1)])
  }
  return {
    schema: args.v ? 'lighting.virtual.score.1' : 'lighting.score.1',
    observation: view.id,
    api: a.api,
    build: a.build,
    inputs: [a.hash, b.hash, ...(args.v ? [candidate.hash] : []), digest(readFileSync(args.reference))],
    coverage,
    regions,
  }
}
function summary(directory) {
  const refs = {},
    guards = { structure: [], desert: [] }
  let api, build, schema
  for (const view of matrix.views) {
    const row = json(join(directory, view.id + '.json'))
    api ??= row.api
    build ??= row.build
    schema ??= row.schema
    assert(['lighting.score.1', 'lighting.virtual.score.1'].includes(schema))
    assert.deepEqual([row.schema, row.observation, row.api, row.build], [schema, view.id, api, build])
    for (const key of ['full', ...Object.keys(view.roi)]) {
      const { total, indirect } = row.regions[key]
      const region = guards[view.shot ? 'desert' : 'structure']
      region.push(total, indirect)
      if (schema === 'lighting.virtual.score.1') {
        for (const channel of ['total', 'indirect']) {
          const band = row.regions[key].hybrid[channel]
          assert.equal(band.next, row.regions[key][channel].next)
          assert.equal(band.noise, row.regions[key][channel].noise)
          region.push(band)
        }
      }
      refs[view.id + '.' + key] = indirect
    }
  }
  const byScene = Object.fromEntries(
    Object.entries(spec.score).map(([scene, keys]) => [
      scene,
      metrics.quality(
        keys.map((key) => refs[key]),
        guards[scene],
      ),
    ]),
  )
  return { api, build, byScene, pass: Object.values(byScene).every((status) => status === 'pass') }
}
const report = args.summary ? summary(args.summary) : score()
if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify(report))
