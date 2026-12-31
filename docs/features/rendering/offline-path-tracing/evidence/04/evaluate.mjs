// No renderer, compiler, Chrome or access to a running machine is required for this audit.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
const here = (path) => readFileSync(new URL(path, import.meta.url))
const json = (path) => JSON.parse(here(path + '.json'))
export const criteria = json('../../fixtures/02/criteria')
export const shots = json('../../fixtures/02/shots')
export const names = ['structure', 'desert', 'detail']
const { budget, statistics, machine, spp, production } = criteria
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const old = (file) => '../03-resume/' + file
const stills = json(old('stills'))
const seals = json(old('stratified/sealed'))
const baseChrome = json(old('core')).chrome
const hash = /^[0-9a-f]{64}$/
const GiB = 2 ** 30
export function range(values) {
  assert.equal(values.length, budget.runs)
  if (values.includes(null)) return { missed: values.filter((v) => v === null).length }
  assert(values.every(Number.isFinite))
  const [min, median, max] = values.toSorted((a, b) => a - b)
  return { min, median, max }
}
const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]
export function checkRss(csv) {
  const [header, ...rows] = csv.trim().split('\n')
  assert.equal(header, 'us,mainBytes,childBytes,childCount,missed')
  const intervals = []
  let last,
    peak = 0,
    peakChild = 0,
    childCount = 0,
    peakAtUs = 0,
    missing = 0
  for (const line of rows) {
    const fields = line.split(',').map(Number)
    assert(fields.length === 5 && fields.every((n) => Number.isSafeInteger(n) && n >= 0))
    const [us, parent, children, count, missed] = fields
    if (last !== undefined) {
      assert(us > last)
      intervals.push(us - last)
    }
    last = us
    if (parent + children > peak) {
      peak = parent + children
      peakAtUs = us
    }
    peakChild = Math.max(peakChild, children)
    childCount = Math.max(count, childCount)
    missing += missed
  }
  assert(intervals.length && peak && peakChild && childCount, 'Expected real child compiler samples')
  return {
    samples: rows.length,
    peak,
    peakAtUs,
    peakChild,
    childCount,
    missing,
    meanPeriodUs: intervals.reduce((a, b) => a + b, 0) / intervals.length,
    maxGapUs: Math.max(...intervals),
    spanS: last / 1e6,
  }
}
function comparePrefix(name, point, reference, regions) {
  const file = old('grouped/' + name + '.' + shots.still.seed + '.' + point.count + '.f64')
  const products = here(file)
  assert.equal(point.sha256, sha(products))
  assert.equal(products.length, reference.length)
  let offset = 0
  const valid = []
  for (const [id, [, , w, h]] of Object.entries(regions)) {
    let sq = 0,
      base = 0,
      light = 0,
      shift = 0
    for (let i = 0; i < w * h; i++, offset += 72) {
      for (let channel = 0; channel < 3; channel++) {
        const part = (buf) =>
          [0, 24, 48].reduce((sum, byte) => sum + buf.readDoubleLE(offset + 8 * channel + byte), 0)
        const expected = part(reference)
        const delta = part(products) - expected
        const factor = [0.2126, 0.7152, 0.0722][channel]
        sq += delta ** 2
        base += expected ** 2
        shift += factor * delta
        light += factor * expected
      }
    }
    const n = w * h
    const rmse = Math.sqrt(sq / (n * 3))
    const nrmse = rmse / Math.max(Math.sqrt(base / (n * 3)), statistics.blackFloor)
    const bias = shift / Math.max(light, statistics.blackFloor * n)
    assert.deepEqual(point.errors[id], { rmse, nrmse, bias, Y: light / n })
    valid.push(nrmse <= statistics.maxNRMSE && Math.abs(bias) <= statistics.maxAbsRelativeBias)
  }
  assert.equal(offset, reference.length)
  assert.equal(point.ok, valid.every(Boolean))
}
export function checkCpu(root, name, round) {
  const stem = resolve(root, 'cpu', round + '-' + name)
  const r = JSON.parse(readFileSync(stem + '.json'))
  const resource = checkRss(gunzipSync(readFileSync(stem + '.csv.gz')).toString())
  const fixed = shots.views[names.indexOf(name)]
  const [w, h] = fixed.size
  const pixelCount = w * h
  const { firstTile, publication, report, before, prefixes, storage } = r
  const grouped = json(old('grouped/' + name))
  assert.equal(r.name, name)
  assert.equal(r.seed, shots.still.seed)
  assert.deepEqual(r.frame, grouped.frame)
  assert.deepEqual(r.frame.size, fixed.size)
  assert.equal(r.frame.time, shots.still.seconds)
  assert.deepEqual(report.cut, grouped.report.cut)
  assert.equal(report.workers, machine.workers)
  assert.equal(report.cachedGeometry, false)
  assert.equal(report.build, grouped.report.build)
  assert.equal(report.paths, pixelCount * spp.at(-1))
  assert.equal(report.centerRays, pixelCount)
  assert.equal(report.triangles, report.cut.instancedTriangles)
  assert(report.rays >= report.paths && report.visibility >= 0)
  assert(before.vertices > 0 && before.triangles > 0 && hash.test(before.signature))
  assert.equal(publication.key, stills[name].publication.key)
  assert.equal(publication.width, w)
  assert.equal(publication.height, h)
  assert(publication.maxPassError <= statistics.linearAbsolute)
  assert.equal(publication.files.length, 10)
  for (const f of publication.files) {
    assert(hash.test(f.digest))
    if (['depth', 'instance', 'normal'].includes(f.name))
      assert.deepEqual(
        f,
        stills[name].publication.files.find((x) => x.name === f.name),
      )
  }
  assert.equal(storage.filmBytes, pixelCount * 144)
  assert.equal(storage.accumulatorScratchBytes, 13 * 8 * pixelCount)
  assert.equal(storage.channelBytes, storage.filmBytes + storage.rgbBytes)
  assert.equal(storage.rgbBytes, 3 * pixelCount)
  assert.equal(storage.checkpointBytes, 0)
  assert.deepEqual(
    [firstTile.tile, firstTile.count, firstTile.paths],
    [0, production.batch, production.batch * production.tile ** 2],
  )
  assert.deepEqual(
    prefixes.map((p) => p.count),
    spp,
  )
  const times = [
    r.prepareS,
    firstTile.seconds,
    ...prefixes.map((p) => p.seconds),
    r.publishS,
    r.verifiedS,
  ]
  assert(times.every((t, i) => Number.isFinite(t) && t > 0 && (!i || times[i - 1] <= t)))
  assert(resource.spanS >= r.verifiedS)
  const reference = here(old('stratified/' + name + '.mean.f64'))
  assert.equal(sha(reference), r.reference)
  assert.equal(r.reference, seals.results[name].mean)
  for (const p of prefixes) comparePrefix(name, p, reference, fixed.roi)
  const reached = prefixes.at(-1).ok ? prefixes.find((p) => p.ok) : null
  assert.equal(r.targetS, reached?.seconds ?? null)
  const peakInstant = Math.max(...r.rss.map((p) => p.bytes))
  const peakProcess = Math.max(...r.rss.map((p) => p.highWaterBytes))
  assert.deepEqual(
    r.rss.map((p) => p.stage),
    [
      'call',
      'frozen',
      'prepared',
      'first-tile',
      'spp-16',
      'spp-64',
      'spp-256',
      'developed',
      'encoded',
      'published',
      'readback',
      'checked',
    ],
  )
  const peakGiB = Math.max(peakInstant, peakProcess, resource.peak) / GiB
  // A separate conservative bound also covers a main-process peak between ticks.
  const boundGiB = (Math.max(peakProcess, peakInstant) + resource.peakChild) / GiB
  const values = {
    prepareS: r.prepareS,
    firstTileS: firstTile.seconds,
    targetS: r.targetS,
    publishS: r.publishS,
    verifiedS: r.verifiedS,
    samples16S: prefixes[0].seconds,
    samples64S: prefixes[1].seconds,
    samples256S: prefixes[2].seconds,
    peakGiB,
    boundGiB,
    variance: r.variance.mean,
    ...Object.fromEntries(Object.entries(r.variance.roi).map(([k, v]) => ['variance.' + k, v])),
    ...Object.fromEntries(
      ['vertices', 'triangles', 'instancedVertices', 'instancedTriangles'].flatMap((k) => [
        ['before.' + k, before[k]],
        ['after.' + k, report.cut[k]],
      ]),
    ),
    paths: report.paths,
    rays: report.rays,
    shadowRays: report.visibility,
    centerRays: report.centerRays,
    vertexAndIndexBytes: report.vertexAndIndexBytes,
    bvhBytes: report.bvhBytes,
    emitterBytes: report.emitterBytes,
    ...storage,
  }
  return {
    name,
    round,
    started: r.started,
    durationS: resource.spanS,
    publication: publication.publication,
    report,
    before,
    reachedSPP: reached?.count ?? null,
    resource,
    values,
  }
}
export function verifyLedger(changes, snapshot) {
  const current = { texture: 0, buffer: 0, query: 0, surface: 0 }
  let peak = 0,
    previous = -1,
    initialized = false
  for (const [frame, kind, delta] of changes) {
    assert(Number.isInteger(frame) && frame >= previous && frame < shots.clip.count)
    assert(Object.hasOwn(current, kind))
    assert(Number.isSafeInteger(delta) && delta !== 0)
    current[kind] += delta
    assert(current[kind] >= 0)
    previous = frame
    if (current.texture > 0 && current.buffer > 0 && current.surface > 0) initialized = true
    peak = Math.max(
      peak,
      Object.values(current).reduce((a, b) => a + b, 0),
    )
  }
  assert(initialized)
  for (const [k, v] of Object.entries(current)) assert.equal(v, snapshot[k])
  assert.equal(
    Object.values(current).reduce((a, b) => a + b, 0),
    snapshot.bytes,
  )
  assert.equal(peak, snapshot.peak)
  return peak
}
export function checkDevice(root, api, name, round) {
  const stem = resolve(root, 'gpu', [api, name, round].join('.'))
  const r = JSON.parse(readFileSync(stem + '.json'))
  assert(!r.failure && r.errors.length === 0)
  assert.equal(r.host, machine.node)
  assert.equal(r.api, api)
  assert.equal(r.name, name)
  assert.equal(r.id, String(round))
  assert.equal(r.chrome, baseChrome)
  assert(r.device.includes(machine.gpu) && !/swiftshader|llvmpipe|software/i.test(r.device))
  assert(r.adapter && !r.adapter.isFallbackAdapter)
  assert(hash.test(r.bundle))
  const view = shots.views[names.indexOf(name)]
  assert.deepEqual(r.frame, json(old('grouped/' + name)).frame)
  for (const [k, v] of Object.entries(view.camera)) {
    const components = [v].flat()
    const camera = [r.camera[k]].flat()
    assert.equal(components.length, camera.length)
    for (let i = 0; i < camera.length; i++) assert(Math.abs(components[i] - camera[i]) < 1e-12, k)
  }
  const { count } = shots.clip
  assert(r.viewS > 0 && r.prepareS >= r.viewS && r.durationMs >= r.prepareS * 1000)
  assert.equal(r.elapsedMs.length, count)
  assert(r.elapsedMs.every((v) => Number.isFinite(v) && v > 0))
  assert.equal(r.resources.presents, count)
  assert.equal(r.resources.surface, 4 * view.size[0] * view.size[1])
  const p95Ms = percentile(r.elapsedMs, 0.95)
  assert.equal(p95Ms, r.p95Ms)
  const trace = readFileSync(stem + '.changes.json.gz')
  assert.equal(sha(trace), r.changeTrace)
  const bytes = verifyLedger(JSON.parse(gunzipSync(trace)), r.resources)
  assert.deepEqual(
    r.samples.map((x) => x.n),
    [144, count - 1],
  )
  for (const sample of r.samples) {
    assert.deepEqual([sample.width, sample.height], view.size)
    assert(sample.min < sample.mean && sample.mean < sample.max && hash.test(sample.sha256))
  }
  return {
    name,
    api,
    round,
    started: r.started,
    durationS: r.durationMs / 1000,
    bundle: r.bundle,
    device: r.device,
    driver: r.driver,
    chrome: r.chrome,
    adapter: r.adapter,
    readbacks: r.samples.map((v) => v.sha256),
    over100: r.elapsedMs.flatMap((t, i) => (t > budget.previewP95Ms ? [i] : [])),
    afterFirstMaxMs: Math.max(...r.elapsedMs.slice(1)),
    warnings: r.warnings,
    values: {
      viewS: r.viewS,
      prepareS: r.prepareS,
      p95Ms,
      medianMs: percentile(r.elapsedMs, 0.5),
      slowestMs: Math.max(...r.elapsedMs),
      peakGiB: bytes / GiB,
      durationS: r.durationMs / 1000,
    },
  }
}
export function assess(api, name, rows) {
  assert.deepEqual(
    rows.map((r) => r.round),
    [0, 1, 2, 3],
  )
  const measured = rows.slice(budget.warmup)
  const values = Object.fromEntries(
    Object.keys(measured[0].values).map((k) => [k, range(measured.map((r) => r.values[k]))]),
  )
  const cpu = api === 'cpu'
  const limits = cpu
    ? {
        prepareS: budget.prepareS,
        firstTileS: budget.firstTileS,
        targetS: budget.targetS[names.indexOf(name)],
        publishS: budget.publishS,
      }
    : { prepareS: budget.previewPrepareS, p95Ms: budget.previewP95Ms }
  const missed = []
  for (const [id, limit] of Object.entries(limits)) {
    if (!(values[id].median <= limit)) missed.push(id)
  }
  for (const row of rows) {
    if (row.durationS > (cpu ? budget.fullTimeoutS : budget.deviceTimeoutS))
      missed.push('timeout.' + row.round)
    if (row.values.peakGiB > (cpu ? budget.peakRSSGiB : budget.previewResourceGiB))
      missed.push('memory.' + row.round)
    if (cpu) {
      assert.equal(row.publication, rows[0].publication)
      assert.deepEqual(row.before, rows[0].before)
      assert.deepEqual(row.report, rows[0].report)
      assert.equal(row.values.variance, rows[0].values.variance)
      if (row.resource.missing) missed.push('rss.gap.' + row.round)
      if (row.values.targetS === null) missed.push('quality.' + row.round)
    } else
      for (const key of ['device', 'driver', 'adapter', 'chrome', 'bundle'])
        assert.deepEqual(row[key], rows[0][key])
  }
  return {
    limits,
    missed,
    peakAllGiB: Math.max(...rows.map((r) => r.values.peakGiB)),
    maxDurationS: Math.max(...rows.map((r) => r.durationS)),
    values,
  }
}
export function checkMachine(root) {
  const environment = JSON.parse(readFileSync(resolve(root, 'cpu/environment.json')))
  assert.equal(environment.architecture, 'arm64')
  assert.equal(environment.platform, 'darwin')
  assert.equal(environment.node, machine.node)
  assert.equal(environment.logical, machine.cores)
  assert.equal(environment.memory, machine.ramGiB * GiB)
  assert.equal(environment.processor, machine.cpu)
  assert.equal(environment.precision, 'f64')
  assert.equal(environment.workers, machine.workers)
  return environment
}
