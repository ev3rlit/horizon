// P1-04 reads the captured batch in order. No engine, measurement runner or browser imports.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import png from 'pngjs'

const tolerance = { width: 1e-5, y: 1e-5, volume: 1e-4 }
const sides = ['port', 'starboard']
const top = ['plate', 'face', '+Y']
const keys = { port: ['lift', 'cap', ['border', 'inner', top]], starboard: top }
const order = [1, 2, 3].flatMap((i) => ['webgl2-' + i, 'webgpu-' + i])
const widthAt = (revision) => (revision % 2 === 0 ? 10 : 8)

// The independent formula in verification-v2. Lengths are integer decimetres.
// Accumulate three times the volume in dm³ to keep the eight tetrahedra exact.
export function reference(width) {
  const b = 2,
    s = 2,
    t = 5,
    h = 40,
    d = 60
  const x = width * 10 - 2 * b,
    y = h - 2 * b,
    z = d - 2 * b
  const body = x * y * z + 2 * b * (x * y + y * z + z * x) + 2 * b * b * (x + y + z)
  const cap = (x - 2 * s) * (z - 2 * s) * t
  return {
    port: { width, y: (h / 2 + t) / 10, volume: (3 * (body + cap) + 4 * b ** 3) / 3000 },
    starboard: { width, y: h / 20, volume: (width * h * d) / 100 },
  }
}

export function errors(actual, target) {
  const result = {}
  for (const [field, limit] of Object.entries(tolerance)) {
    assert.ok(Number.isFinite(actual[field]), field + ' missing')
    result[field] = Math.abs(actual[field] - target[field])
    assert.ok(result[field] <= limit, field + ': expected ' + target[field] + ', got ' + actual[field])
  }
  return result
}

// Fixed B01 projection. Use a 3x3 majority at each strip and silhouette probe.
export function decode({ width, height, data }) {
  assert.deepEqual([width, height], [640, 360])
  function lit(x) {
    let n = 0
    for (let row = 179; row <= 181; row++)
      for (let col = x - 1; col <= x + 1; col++) if (data[(row * width + col) * 4 + 1] > 127) n++
    return n >= 5
  }
  assert.deepEqual([4, 12, 230, 320, 410].map(lit), [false, true, true, false, true])
  assert.equal(lit(164), lit(476))
  const bits = [52, 44, 36, 28, 20].map(lit)
  return { displayed: bits.reduce((n, bit) => 2 * n + Number(bit), 0), width: lit(164) ? 10 : 8 }
}

export function checkEdit(sample, revision, display) {
  const width = widthAt(revision)
  const { frame, submitted, geometry } = sample.draw
  assert.deepEqual(
    [sample.revision, geometry.evaluated, frame, submitted],
    [revision, revision, revision, revision + 1],
  )
  assert.deepEqual(display, { displayed: revision, width })
  assert.deepEqual(sample.display, display)
  assert.equal(geometry.width, width)
  assert.deepEqual(
    geometry.edit,
    revision === 0
      ? null
      : {
          document: 'industrialCrate',
          revision: revision - 1,
          call: 'plate',
          field: 'width',
          value: width,
        },
  )
  const expected = reference(width)
  const delta = {}
  for (const side of sides) {
    const { selection, hit } = geometry[side]
    assert.deepEqual(selection, { part: side, face: keys[side] })
    assert.equal(hit.revision, revision)
    assert.ok(hit.instance && Number.isInteger(hit.triangle) && hit.triangle >= 0)
    delta[side] = errors(geometry[side], expected[side])
  }
  assert.notEqual(geometry.port.hit.instance, geometry.starboard.hit.instance)
  return delta
}

export function rank29(times) {
  assert.equal(times.length, 30)
  assert.ok(times.every((ms) => Number.isFinite(ms) && ms >= 0))
  return times.toSorted((a, b) => a - b)[28]
}

function compare(dir, result) {
  function read(file, digest) {
    const data = readFileSync(join(dir, file))
    assert.equal(createHash('sha256').update(data).digest('hex'), digest, file)
    return data
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json')))
  assert.deepEqual(
    manifest.runs.map((r) => r.id),
    order,
  )
  const config = JSON.parse(read('config.json', manifest.configSha256))
  const summary = JSON.parse(read('summary.json', manifest.summarySha256))
  assert.equal(config.scene, 'B01')
  assert.equal(summary.length, 2)
  assert.equal(config.seed, 42)
  assert.deepEqual(config.size, [640, 360])
  assert.deepEqual(
    config.widths,
    Array.from({ length: 31 }, (_, i) => widthAt(i)),
  )
  assert.deepEqual(config.camera.position, [0, 8, 27])
  const armor = JSON.parse(readFileSync(new URL('../armor.source.json', import.meta.url)))
  const initial = config.initial
  assert.equal(initial.id, 'industrialCrate')
  assert.equal(initial.seed, config.seed)
  assert.deepEqual(initial.program.compose.slice(0, 8), armor.program.compose)
  assert.deepEqual(initial.outputs, [...armor.outputs, 'casing'])
  result.build = config.build
  let previousStamp = ''
  const images = new Map(),
    partners = new Map()
  for (const { id, stamp, sha256 } of manifest.runs) {
    result.at = { id }
    const run = JSON.parse(read(id + '.json', sha256))
    assert.ok(stamp > previousStamp && stamp === run.stamp)
    previousStamp = stamp
    const [api, number] = id.split('-')
    assert.deepEqual(
      [run.status, run.api, run.lastConfirmed, run.samples.length],
      ['complete', api, 30, 31],
    )
    const times = []
    let confirmed = 0
    for (const [revision, sample] of run.samples.entries()) {
      result.at = { id, revision }
      if (!images.has(sample.image)) {
        const bytes = read(sample.image, manifest.frames[sample.image])
        images.set(sample.image, decode(png.PNG.sync.read(bytes)))
      }
      const delta = checkEdit(sample, revision, images.get(sample.image))
      result.captures++
      assert.ok(Number.isFinite(sample.accepted) && sample.accepted >= confirmed)
      confirmed = sample.confirmed
      const latency = confirmed - sample.accepted
      assert.ok(Number.isFinite(confirmed) && latency >= 0 && latency <= (revision ? 15000 : 55000))
      assert.equal(latency, sample.elapsed)
      if (!revision) continue
      times.push(latency)
      const { geometry } = sample.draw
      const group = result.byWidth[widthAt(revision)]
      for (const side of sides) {
        for (const field of Object.keys(tolerance))
          group.maxError[side][field] = Math.max(group.maxError[side][field], delta[side][field])
      }
      const pair = number + '/' + revision
      if (api === 'webgl2') partners.set(pair, geometry)
      else {
        const other = partners.get(pair)
        assert.deepEqual(geometry.edit, other.edit)
        for (const side of sides) {
          assert.deepEqual(geometry[side].selection, other[side].selection)
          const difference = errors(geometry[side], other[side])
          for (const field of Object.keys(tolerance))
            result.maxPairError[field] = Math.max(result.maxPairError[field], difference[field])
        }
        partners.delete(pair)
        group.pairs++
      }
      group.edits++
      result.edits++
      result.lastGood = result.at
    }
    result.at = { id, field: 'p95' }
    const p95 = rank29(times)
    assert.equal(p95, run.p95)
    assert.equal(p95, summary.find((entry) => entry.api === api).runs[Number(number) - 1])
    result.runs.push({
      id,
      edits: times.length,
      rank29Revision: times.indexOf(p95) + 1,
      recordedMs: run.p95,
      recomputedMs: p95,
    })
  }
  result.at = { field: 'coverage' }
  assert.equal(partners.size, 0)
  assert.equal(result.edits, 180)
  for (const group of Object.values(result.byWidth))
    assert.deepEqual([group.edits, group.pairs], [90, 45])
  result.at = { field: 'summary' }
  for (const stats of summary) {
    const runs = result.runs.filter((r) => r.id.startsWith(stats.api + '-')).map((r) => r.recomputedMs)
    const [min, median, max] = runs.toSorted((a, b) => a - b)
    assert.deepEqual(stats, { api: stats.api, runs, min, median, max })
  }
  result.uniqueImages = images.size
  result.status = 'complete'
}

if (import.meta.main) {
  const zero = () => ({ width: 0, y: 0, volume: 0 })
  const group = (width) => ({
    edits: 0,
    pairs: 0,
    reference: reference(width),
    maxError: { port: zero(), starboard: zero() },
  })
  const result = {
    status: 'incomplete',
    tolerance,
    captures: 0,
    edits: 0,
    byWidth: { 8: group(8), 10: group(10) },
    maxPairError: zero(),
    runs: [],
    lastGood: null,
    firstDifference: null,
  }
  try {
    compare(process.argv[2], result)
  } catch (error) {
    result.firstDifference = { ...result.at, message: error.message }
    process.exitCode = 1
  }
  delete result.at
  console.log(JSON.stringify(result, null, 2))
}
