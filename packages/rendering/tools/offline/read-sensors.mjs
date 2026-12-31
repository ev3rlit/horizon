import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { read, digest, names } from './metrics.mjs'
const [directory, measurements] = process.argv.slice(2)
const { structure, desert, clip } = read('shots')
const { geometry } = read('criteria')
const { frontM, verticalM } = read('expected')
const get = (path) => JSON.parse(readFileSync(path, 'utf8'))
const results = []
const devices = []
const rays = get(join(measurements, 'wave-rays.json'))
assert.deepEqual(rays, get(join(measurements, 'wave-rays-reopened.json')))
assert.equal(rays.length, 6)
function check(api, name, edit, mode, trace) {
  const sand = name === 'desert'
  const { values, base } = trace
  const expected = (sand ? frontM : verticalM)[edit]
  const reach = sand ? desert.radiiM[edit] : structure.reachM / structure.verticalWeights[edit]
  assert.equal(values.length, clip.count)
  assert.equal(values[0], null)
  const max = Math.max(
    ...values.slice(1).map((v, i) => Math.abs(v - ((i + 1) * reach) / clip.count)),
    Math.abs(base - expected),
  )
  assert(max <= geometry.waveM, JSON.stringify({ api, name, max }))
  const events = (sand ? desert.marks : []).map(({ position: [x, , z] }) => {
    const target = Math.hypot(x, z)
    const arrivals = values.flatMap((v, n) => (n && v >= target && values[n - 1] < target ? [n] : []))
    assert.equal(arrivals.length, 1)
    const first = arrivals[0],
      a = values[first - 1],
      b = values[first]
    // Interpolate two real observations straddling this ruler, independent of the analytic clock.
    const measured = (first - 1 + (target - a) / (b - a)) / clip.fps
    const reference = (clip.periodSeconds * target) / reach
    assert.equal(first, Math.ceil(reference * clip.fps))
    assert(Math.abs(measured - reference) <= geometry.arrivalSeconds)
    return { first, measured, reference, seconds: Math.abs(measured - reference) }
  })
  results.push({
    api,
    name,
    edit,
    mode,
    max,
    expected,
    base,
    events,
    hash: digest(JSON.stringify(values)),
  })
}
for (const r of rays) for (const row of r.rows) check('cpu', r.name, r.edit, row.spp, row)
for (const name of names.slice(0, 2)) {
  for (const api of ['webgpu', 'webgl2']) {
    const [original, opened] = [1, 2].map((i) =>
      get(join(directory, [api, name, 'wave', i, 'json'].join('.'))),
    )
    for (const record of [original, opened]) {
      assert(!record.failure && !record.errors.length && record.elapsedMs <= 90000)
      assert.equal(record.waves.length, 3)
      assert.deepEqual(record.waves[0], record.waves[2])
    }
    assert.deepEqual(opened.waves, original.waves)
    for (const [edit, row] of original.waves.entries()) {
      assert.deepEqual(row.original, rays.find((x) => x.name === name && x.edit === edit).original)
      check(api, name, edit, 'f32', row)
    }
    devices.push(original, opened)
  }
}
for (const r of results.filter((x) => x.edit === 0))
  assert.equal(
    r.hash,
    results.find((x) => x.api === r.api && x.mode === r.mode && x.name === r.name && x.edit === 2).hash,
  )
const maxM = Math.max(...results.map((r) => r.max))
const maxS = Math.max(...results.flatMap((r) => r.events.map((e) => e.seconds)))
console.log('rows', results.length, 'maxDistanceM', maxM, 'maxArrivalS', maxS)
writeFileSync(
  join(measurements, 'sensors.json'),
  JSON.stringify({ maxM, maxS, results, devices }, null, 2) + '\n',
)
