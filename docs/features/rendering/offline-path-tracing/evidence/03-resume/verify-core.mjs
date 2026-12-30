/** Recheck the recorded A–G and I/J data, including the original (failed) cases.
 * Includes editing sessions in both hosts. Reels and first-viewer review are separate. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { verifyRadiance, readEvidence } from './verify-radiance.mjs'
const json = (name) => JSON.parse(readEvidence(name + '.json'))
const shots = ['structure', 'desert', 'detail', 'room']
const backends = ['cpu', 'webgpu', 'webgl2']
const { geometry, statistics, seeds } = json('../../fixtures/02/criteria')
const { clip, structure, desert, still } = json('../../fixtures/02/shots')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const versions = new Set(),
  builds = new Set()
const device = (row) => {
  versions.add(row.chrome)
  if (row.bundle) builds.add(row.bundle)
  assert(!row.failure && row.errors.length === 0)
  assert(/M1 Max/.test(row.device) && !/swiftshader|llvmpipe/i.test(row.device))
  if ('elapsedMs' in row) assert(row.elapsedMs < 90000)
}
const a = json('central-visibility').results
const again = json('reopened-visibility').results
assert.equal(a.length, 12)
assert.equal(again.length, 12)
for (const api of backends)
  for (const name of shots) {
    const find = (rows) => rows.find((v) => v.api === api && v.name === name)
    const row = find(a),
      restored = find(again)
    const frame = json('triangles/' + name + '.input').frame
    for (const x of [row, restored]) {
      assert.deepEqual(x.evidence.frame, frame)
      assert.equal(x.pixels, frame.size[0] * frame.size[1])
      assert(x.source && x.observation && x.pass && x.interior > 0)
      assert.equal(x.excluded + x.interior, x.pixels)
      assert.equal(x.idMismatch + x.missMismatch + x.depthMismatch + x.nonfinite, 0)
      assert(x.maxRatio <= 1)
      if (api !== 'cpu') device(x.evidence)
    }
    assert.deepEqual(row.evidence.frame, restored.evidence.frame)
    assert.deepEqual(row.evidence.buffers.hit, restored.evidence.buffers.hit)
  }
assert(json('raster-initial').results.some((x) => !x.pass))
assert(json('reopened-initial').results.some((x) => x.idMismatch > 0))
const b = json('channels'),
  b2 = json('reopened-channels')
assert.deepEqual(b.geometry, b2.geometry)
assert.equal(b.geometry.length, 2)
for (const { rows } of b.geometry) {
  assert.deepEqual(
    rows.map((x) => x.dust),
    [0.18, 0.6, 0.18],
  )
  assert.equal(new Set(rows.map((x) => x.cut)).size, 1)
  assert.deepEqual(rows[0], rows[2])
}
assert.equal(b.reports.length, 4)
const errors = []
for (const [i, r] of b.reports.entries()) {
  device(r)
  const reopened = b2.reports[i]
  device(reopened)
  assert.deepEqual(r.coat, reopened.coat)
  const [initial, z, edited, back] = r.coat.rows
  assert.notDeepEqual(initial.gpu, edited.gpu)
  assert.deepEqual(initial, back)
  for (const type of ['cpu', 'gpu'])
    assert.deepEqual(
      z[type].slice(0, 3).map((x) => x[3]),
      [0.25, 0.5, 0.75],
    )
  for (const { name, cpu, gpu } of r.coat.rows) {
    assert.equal(gpu.length, name === 'gradient' ? 3 : 64)
    for (const [j, sample] of gpu.entries()) {
      assert(Math.abs(sample[5] - 0.0005) < 1e-9)
      for (let k = 0; k < 5; k++) errors.push(Math.abs(sample[k] - cpu[j][k]))
    }
  }
}
const peak = Math.max(...errors)
assert(peak <= geometry.channelAbsolute)
const c = json('panel-motion')
assert.equal(c.boundaries.length, 9)
for (const v of c.boundaries)
  assert(
    v.ref <= 0.1 &&
      v.castRef <= 0.1 &&
      v.silhouette <= geometry.maxSilhouettePx &&
      v.shadow <= geometry.maxShadowPx &&
      v.holes === 0 &&
      v.checkedSeam > 0 &&
      v.triangles <= geometry.maxTriangles,
  )
assert(
  c.maxChange >= 1 &&
    c.maxShadowChange >= 1 &&
    c.selfShadow.projectedRunPx >= 1 &&
    c.selfShadow.unshadedFlat,
)
assert(c.mirror.positionError <= 0.00025 && c.shutter.orderInvariant && c.shutter.restored)
assert(c.peakRSS > 0)
assert.equal(c.travel.keys.length, 24)
assert(
  c.travel.changes.length > 0 && c.travel.changes.every((v) => v.edgePx <= 0.5 && v.shadowPx <= 0.5),
)
const bars = json('holes-again')
assert.equal(bars.length, 6)
for (const api of backends) {
  const rows = bars.filter((x) => x.api === api)
  assert.equal(
    rows.reduce((n, x) => n + x.holes, 0),
    78140,
  )
  assert.equal(
    rows.reduce((n, x) => n + x.checked, 0),
    577760,
  )
  assert(rows.every((x) => x.wrong === 0))
  if (api !== 'cpu') rows.forEach((x) => device(x.report))
}
assert(Object.values(json('../03/d06-mask').pass).every((x) => x === true))
const analytic = json('../03/transport')
assert.equal(analytic.polar.pass, false)
assert(analytic.concentric.pass)
assert.deepEqual(analytic.concentric.data, json('transport'))
const expected = json('../../fixtures/02/expected')
const targets = [
  Array(3).fill(expected.diffuse.uniform),
  expected.metal,
  Array(3).fill(expected.roughWhite),
  expected.slit.indirect,
  expected.slit.indirect,
]
const errorsByChannel = []
for (const [i, trial] of json('transport').entries()) {
  const source = i === 4 ? Array.from({ length: 16 }, (_, k) => 65536 + k) : seeds
  assert.deepEqual(trial.seeds, source)
  assert.equal(trial.spp, 65536)
  assert.equal(trial.samples.length, source.length)
  assert.equal(trial.channel, i < 3 ? 'direct' : 'indirect')
  for (const [c, goal] of targets[i].entries()) {
    const values = trial.samples.map((row) => row[c])
    const mean = values.reduce((a, b) => a + b, 0) / source.length
    const d = mean - goal
    const t = i === 4 ? 2.13145 : statistics.t7
    const delta =
      t *
      Math.sqrt(values.reduce((s, x) => s + (x - mean) ** 2, 0) / source.length / (source.length - 1))
    const saved = trial.result[c]
    assert(Math.abs(d) <= Math.max(statistics.analyticAbsolute, statistics.analyticRelative * goal))
    assert(Math.abs(d - saved.bias) < 1e-12 && Math.abs(mean - saved.mean) < 1e-12)
    assert(Math.abs(d - delta - saved.ci[0]) < 1e-12 && Math.abs(d + delta - saved.ci[1]) < 1e-12)
    errorsByChannel.push(Math.abs(d) / goal)
  }
}
// 03's first run used an older identity encoding. Compare every scalar other
// than those identity bytes. Compare the new opening and reopening in full.
const comparable = (data) =>
  JSON.parse(
    JSON.stringify(data, (k, v) => {
      if (['key', 'sourceKey', 'viewKey'].includes(k)) {
        assert.match(v, /^[0-9a-f]{64}$/)
        return undefined
      }
      return v
    }),
  )
for (const name of ['d06-mask', 'd06-visibility']) {
  assert.deepEqual(comparable(json(name)), comparable(json('../03/' + name)))
  assert.deepEqual(json(name), json('reopened-' + name))
}
const control = json('room-control')
assert(control.pass && control.indirect.lower > 0)
assert.equal(control.maskDigest, json('../../fixtures/02/d06').maskDigest)
assert.equal(
  control.variants.reduce((a, v) => a + v.stats.camera, 0),
  479232,
)
assert(
  control.direct.every(
    (x) => Math.max(Math.abs(x.lower), Math.abs(x.upper)) <= statistics.maxD06DirectDrift,
  ),
)
assert.equal(control.variants[2].peak, 0)
const d06 = json('d06-mask'),
  visibility = json('d06-visibility')
for (const v of d06.variants) {
  const r = visibility.rows.find((r) => r.variant === v.variant)
  assert.equal(v.sourceKey, r.sourceKey)
  assert.equal(v.viewKey, r.viewKey)
}
const lens = json('lens')
assert.deepEqual(
  lens.map((l) => l.name),
  shots.slice(0, 3),
)
for (const [index, l] of lens.entries()) {
  const [a, b, c] = l.records
  assert.deepEqual(a, c)
  assert(l.focusM > 0 && l.sensorHeightM === 0.024 && l.maxErrorM < 1e-10)
  assert(l.maxRadiusM <= l.diameterM / 2 + 1e-12 && l.maxRadiusM > l.diameterM * 0.49)
  assert.equal(l.diameterM, l.focalM / 2)
  assert.notEqual(a.hash, b.hash)
  assert.notEqual(a.accumulation, b.accumulation)
  assert.equal(a.surface, b.surface)
  assert.equal(l.source, json('triangles/' + l.name + '.input').frame.sourceKey)
}
assert(json('bundle').success)
const catalog = json('catalog')
const offline = '@everlight/rendering/offline'
assert.deepEqual(
  catalog.modules.map((m) => m.id),
  [offline, offline + '/node'],
)
assert(catalog.modules.every((m) => m.summary && m.source.endsWith('.ts')))
const listed = new Set(catalog.functions.map((f) => f.id))
assert(listed.size === catalog.functions.length && catalog.functions.every((f) => f.summary))
for (const name of [
  'freezeFrame',
  'restoreFrame',
  'observeCenters',
  'pathTrace',
  'pathSamples',
  'realtime',
  'output',
  'deliver',
  'lightGroups',
])
  assert(listed.has(offline + '#' + name))
for (const name of ['diskFilmStore', 'publishFilm', 'nativeExecutor', 'verifyFilm'])
  assert(listed.has(offline + '/node#' + name))
assert(listed.has('@everlight/rendering/features#surfaceObservation'))
assert.equal(catalog.lookups.length, 5)
for (const { id, signatures } of catalog.lookups) assert(listed.has(id) && signatures.length)
const regression = json('regression')
const raw = readEvidence('commands.tap.json.gz')
assert.equal(sha(raw), regression.tap)
const logs = JSON.parse(gunzipSync(raw))
assert.deepEqual(Object.keys(logs), [
  'base/reference',
  'base/scans',
  'base/composition',
  'base/consumers',
  'base2',
  'offline',
  'rendering-all',
])
for (const [label, log] of Object.entries(logs)) {
  const run = regression.suites[label]
  assert.equal(sha(log), run.sha256)
  assert(run.tests > 0 && run.tests === run.pass)
  for (const field of ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const saved = Number(new RegExp('^# ' + field + ' (\\d+)$', 'm').exec(log)?.[1])
    assert.equal(saved, run[field])
  }
  assert.equal(run.fail + run.cancelled + run.skipped + run.todo, 0)
}
assert.equal(regression.typescript.length, 4)
assert.deepEqual(regression.builds, ['scan', 'editor'])
assert(regression.native.includes('binding.cpp'))
const analyticRows = logs.offline
  .split('\n')
  .filter((row) => row.startsWith('# {"name":'))
  .map((row) => JSON.parse(row.slice(2)))
  .filter((row) => row.spp === 65536)
assert.deepEqual(analyticRows, json('transport'))
assert.equal(regression.guide, readEvidence('guide.txt').toString().trim())
const radiance = verifyRadiance()
assert.deepEqual(radiance, json('radiance-review'))
const cross = json('cross')
assert.equal(cross.length, 6)
for (const x of cross) {
  assert(x.relative <= 1e-6 && x.depth <= 1e-5 && x.samples === 2048)
  assert.equal(x.frame.sourceKey, json('triangles/' + x.name + '.input').frame.sourceKey)
  const { report } = json(x.method + '/' + x.name)
  assert.deepEqual(x.cut, report.cut)
  assert.equal(report.cut.instancedTriangles, report.triangles)
}
const f = json('recovery')
assert(!f.small && f.handoffs >= 2)
assert.equal(f.records.length, 2)
for (const r of f.records) {
  const [width, height] = r.frame.size
  const fixed = json('grouped/' + r.name)
  assert.deepEqual(r.frame, fixed.frame)
  const { batch, prefix, split, concurrentResume: resumed, reverse } = r.results
  assert.equal(r.interruption.completed.count, 4)
  assert.equal(batch.report.paths, 64 * width * height)
  assert.equal(prefix.report.paths, 16 * width * height)
  assert.equal(split.report.paths, 48 * width * height)
  assert.equal(resumed.report.paths, 64 * width * height - 4096)
  assert.equal(Object.keys(batch.hashes).length, 9)
  for (const x of [batch, reverse, split, resumed]) {
    assert.equal(x.spp, 64)
    assert.equal(x.report.build, fixed.report.build)
    assert.deepEqual(x.report.cut, fixed.report.cut)
    assert(x.passError <= statistics.linearAbsolute)
    assert.deepEqual(x.hashes, batch.hashes)
  }
  assert.notEqual(batch.display.firstHash, batch.display.secondHash)
  assert.equal(batch.display.additionalRays, 0)
}
// Full-size edits change one declaration each. A zero-gain dial changes first hits
// through alpha, while turning the sun only changes the radiance calculation.
const plates = json('edits')
const lights = json('stable-lights')
const edits = {
  detail: {
    original: {},
    reverse: { sunSide: -1 },
    dust: { dust: 0.6 },
    flat: { depthM: 0 },
    dark: { seam: 0 },
    reset: {},
  },
  structure: { original: {}, scanOff: { gain: 0 } },
  desert: { original: {}, scanOff: { gain: 0 } },
}
let editCount = 0
for (const [name, variants] of Object.entries(edits)) {
  const fixed = json('grouped/' + name)
  const { original } = plates[name]
  const [w, h] = fixed.frame.size
  assert.deepEqual(Object.keys(plates[name]), Object.keys(variants))
  assert.deepEqual(original.frame, fixed.frame)
  assert.equal(original.cut, fixed.report.cut.signature)
  const countHash = sha(new Uint8Array(new Uint32Array(w * h).fill(64).buffer))
  for (const [id, patch] of Object.entries(variants)) {
    const { change, ...r } = plates[name][id]
    editCount++
    assert.deepEqual(r.patch, patch)
    assert.equal(r.frame.time, still.seconds)
    assert.deepEqual(r.frame.size, [w, h])
    // The seam power is compiled as an emissive literal. The other edits use
    // runtime inputs or geometry bounds and reuse the generated material program.
    assert.match(r.build, /^[0-9a-f]{64}$/)
    assert.equal(r.build !== fixed.report.build, id === 'dark')
    assert.equal(r.ev, name === 'structure' ? 0 : -4)
    assert.equal(r.spp, 64)
    assert.equal(r.hashes.counts, countHash)
    assert.equal(Object.keys(r.hashes).length, 9)
    for (const v of [r.key, r.deliveryKey, r.image, ...Object.values(r.hashes)])
      assert.match(v, /^[0-9a-f]{64}$/)
    if (name !== 'structure') assert.match(r.warm, /^[0-9a-f]{64}$/)
    for (const m of Object.values(r.means)) {
      assert(Object.values(m).every((v) => Number.isFinite(v) && v >= 0))
      assert(
        Math.abs(m.radiance - (m.emission + m.direct + m.indirect)) <= 1e-11 * Math.max(1, m.radiance),
      )
    }
    if (id === 'original') continue
    if (id === 'reset') {
      assert.deepEqual(r, original)
      assert(Object.values(change).every((v) => v === 0))
      continue
    }
    assert.notEqual(r.key, original.key)
    assert.notEqual(r.image, original.image)
    assert(change.changedPixels > 0 && change.changedPixels <= w * h && change.meanCodeDelta > 0)
    assert.equal(r.frame.sourceKey === original.frame.sourceKey, id === 'dust' || id === 'scanOff')
    assert.equal(r.cut !== original.cut, id === 'flat')
    for (const [field, count] of [
      ['instance', 'changedIDs'],
      ['depth', 'changedDepth'],
      ['normal', 'changedNormals'],
    ]) {
      assert.equal(r.hashes[field] === original.hashes[field], change[count] === 0)
      if (id !== 'flat' && id !== 'scanOff') assert.equal(change[count], 0)
    }
    if (id === 'flat')
      assert(change.changedNormals > 0 && change.changedDepth > 0 && change.largestDepthChangeM > 0)
    if (id === 'scanOff') {
      assert(change.changedIDs > 0 && change.changedDepth > 0)
      const region = name === 'structure' ? 'ring' : 'front'
      assert(original.means[region].emission > 0)
      assert.equal(r.means[region].emission, 0)
      const expected =
        name === 'structure'
          ? { sodium: structure.sodium, filament: structure.filament }
          : { seam: desert.seam }
      assert.deepEqual(Object.keys(lights[name]), Object.keys(expected))
      for (const [lamp, power] of Object.entries(expected)) {
        const stable = lights[name][lamp]
        assert.deepEqual(
          stable.expected,
          json('../../fixtures/02/shots').emission.amber.map((c) => c * power),
        )
        assert(stable.centers >= stable.pixels && stable.centers <= w * h)
        assert.equal(stable.pixels, stable.matched.length)
        const indices = new Set()
        let hits = 0
        for (const [pixel, n] of stable.matched) {
          assert(Number.isInteger(pixel) && pixel >= 0 && pixel < w * h && !indices.has(pixel))
          assert(Number.isInteger(n) && n > 0 && n <= r.spp)
          indices.add(pixel)
          hits += n
        }
        assert.equal(hits, stable.hits)
        assert.match(stable.before, /^[0-9a-f]{64}$/)
        assert.match(stable.after, /^[0-9a-f]{64}$/)
        assert.equal(stable.power, power)
        assert(stable.pixels > 0 && stable.pixels <= w * h)
        assert(stable.hits >= stable.pixels && stable.hits <= r.spp * stable.pixels)
      }
    }
  }
}
const { original, dark, reverse } = plates.detail
assert(original.means.left.radiance < reverse.means.left.radiance)
assert(original.means.right.radiance > reverse.means.right.radiance)
assert(original.means.seam.emission > dark.means.seam.emission)
for (const {
  name,
  results: { batch },
} of f.records) {
  assert.deepEqual(plates[name].original.hashes, batch.hashes)
  assert.equal(plates[name].original.image, batch.display.image)
}
const stills = json('stills')
for (const [name, item] of Object.entries(stills)) {
  const { row, publication: p, subset, pixels, sha256 } = item
  const original = plates[name].original
  const [width, height] = original.frame.size
  assert.equal(row.view, name)
  assert.equal(row.mode, 'still')
  assert.equal(row.spp, 16)
  assert.equal(row.paths, width * height * 16)
  assert.equal(row.written, 1)
  assert.equal(row.reused, 0)
  assert.equal(p.schema, 'film.output.2')
  assert.deepEqual([p.width, p.height], [width, height])
  assert.equal(p.key, original.key)
  assert.equal(p.maxPassError, row.maxPassError)
  assert(p.maxPassError <= statistics.linearAbsolute)
  assert.match(p.publication, /^[0-9a-f]{64}$/)
  assert.match(p.preview, /^[0-9a-f]{64}\.png$/)
  const channels = Object.fromEntries(p.files.map((file) => [file.name, file]))
  assert.deepEqual(Object.keys(channels).sort(), [...Object.keys(original.hashes), 'rgb'].sort())
  for (const c of ['instance', 'depth', 'normal']) assert.equal(channels[c].digest, original.hashes[c])
  assert.equal(
    channels.counts.digest,
    sha(new Uint8Array(new Uint32Array(width * height).fill(16).buffer)),
  )
  assert.equal(subset, name + '.' + still.seed + '.16.f64')
  const data = readEvidence('grouped/' + subset)
  assert.equal(sha(data), sha256)
  assert.equal(data.length, pixels * 9 * 8)
}
assert.deepEqual(Object.keys(stills), ['structure', 'desert', 'detail'])
const exposures = json('shutter')
assert.equal(exposures.length, 6)
for (const { label, data, size, paths, receipt } of exposures) {
  const n = label === 'opening' ? 0 : 184
  const offsets = label === 'ordinary' ? [-3, -1, 1, 3] : [1, 3]
  assert.equal(data.pcmCalls, 1)
  assert.equal(receipt.start, n * 2000)
  assert.equal(data.png, receipt.png)
  assert.equal(paths, 16 * size[0] * size[1] * offsets.length)
  assert(data.maxPassError <= statistics.linearAbsolute)
  assert.deepEqual(
    data.samples,
    offsets.map((d) => ({ time: (n * 16 + d) / 384, weight: 1 / offsets.length })),
  )
}
const rejection = json('refusals')
const faults = json('../../fixtures/02/failures')
assert.equal(rejection.pass, 23)
assert.equal(rejection.checkpoint.paths, 16)
assert(rejection.checkpoint.bytes > 4)
assert.equal(rejection.mutations.length, 23)
assert.equal(faults.length, 23)
for (const [i, { got, op, pass, manifest, rightKey }] of rejection.mutations.entries()) {
  const f = faults[i]
  assert.equal(op, f.op)
  assert(pass)
  assert.deepEqual(got, { code: f.code, path: f.path, needs: f.needs })
  assert.equal(manifest, rejection.previous)
  assert.equal(rightKey, rejection.mutations[0].rightKey)
}
const waves = json('waves')
assert.equal(waves.fps, clip.fps)
assert.equal(waves.count, clip.count)
assert.deepEqual(waves.orders, ['forward', 'reverse', 'seek'])
assert.deepEqual(waves.evidence[0], waves.evidence[2])
assert.equal(waves.evidence.length, 3)
for (const [k, rows] of waves.evidence.entries()) {
  assert.equal(rows.length, 2)
  for (const [i, { frame, base, marks, output }] of rows.entries()) {
    if (k === 0) assert.deepEqual(frame, json('triangles/' + shots[i] + '.input').frame)
    const extent = i ? desert.radiiM[k] : structure.reachM / structure.verticalWeights[k]
    assert(Math.abs(base - (extent * still.seconds) / clip.periodSeconds) <= geometry.waveM)
    assert.equal(marks.length, i ? 3 : 0)
    for (const { intended, resolved, first, r } of marks) {
      const event = (clip.periodSeconds * r) / extent
      assert(
        Math.abs(resolved - event) <= geometry.arrivalSeconds &&
          Math.abs(intended - event) <= geometry.arrivalSeconds,
      )
      assert.equal(first, Math.ceil(event * clip.fps))
    }
    assert.deepEqual(output[16], output[64])
    assert.deepEqual(output[16], output[256])
    assert.deepEqual(
      output[16].events,
      marks.map((m) => m.first),
    )
    assert(output[16].maxError <= geometry.waveM)
    assert.deepEqual(
      output[16].selected.map((row) => row.n),
      waves.seek,
    )
  }
}
const sensors = json('sensors')
assert.equal(sensors.devices.length, 8)
sensors.devices.forEach(device)
assert.equal(sensors.results.length, 30)
for (const r of sensors.results) {
  assert(r.max <= geometry.waveM && Math.abs(r.base - r.expected) <= geometry.waveM)
  if (r.name === 'desert')
    assert.deepEqual(
      r.events.map((x) => x.first),
      r.edit === 1 ? [93, 42, 121] : [117, 52, 151],
    )
  for (const e of r.events) assert(Math.abs(e.reference - e.measured) <= geometry.arrivalSeconds)
}
assert.deepEqual(json('wave-rays'), json('wave-rays-reopened'))
const moving = json('moving')
assert.equal(moving.length, 4)
for (const r of moving) {
  device(r)
  assert.equal(r.motion.frames.length, clip.count)
  assert(r.cameraErrorM <= 1e-10)
  for (const [n, p] of r.motion.frames.entries()) assert(n === p.n && p.time === n / clip.fps)
  assert.equal(new Set(r.motion.samples.map((x) => x.sha256)).size, 8)
}
const rulers = json('rulers')
assert.equal(rulers.length, 9)
assert.deepEqual(rulers.slice(6), rulers.slice(0, 3))
for (const r of rulers) {
  assert.equal(r.n, Math.ceil(r.t * clip.fps))
  assert.deepEqual(r.crossings, [r.n, r.n, r.n])
  for (const [i, spp] of [16, 64, 256].entries()) {
    assert.deepEqual(
      r.rows.map((f) => f.signal[i].spp),
      Array(6).fill(spp),
    )
    assert.deepEqual(
      r.rows.map((f) => f.signal[i].hit > 0),
      [false, false, true, true, true, true],
    )
  }
}
// A long, loaded browser session can be split at the *reset*, never in
// the middle of an authoring -> CPU -> exposure -> realtime -> reset cycle.
let hostChecks = 0,
  browserJobs = 0
function readHost(name) {
  const row = json(name)
  browserJobs++
  if (row.part === undefined || row.part === 'all') return row
  assert.equal(row.part, 'switch')
  const controls = json(name + '-controls')
  browserJobs++
  device(controls)
  assert.equal(controls.part, 'controls')
  assert(controls.passed)
  for (const field of ['host', 'api', 'shot', 'chrome', 'device'])
    assert.equal(row[field], controls[field])
  assert.deepEqual(controls.frames, [row.frames[0]])
  assert.equal(controls.exercises.length, 4)
  return { ...row, exercises: [...controls.exercises, ...row.exercises] }
}
const slow = json('scan-webgl2-2-initial')
assert.match(slow.failure, /exceeded 90000 ms/)
assert.equal(slow.frames.at(-1).label, 'return')

for (const api of backends.slice(1))
  for (const shot of [1, 2]) {
    const standalone = readHost('scan-' + api + '-' + shot)
    const editor = readHost('editor-' + api + '-' + shot)
    assert.deepEqual(standalone.frames, editor.frames)
    assert.deepEqual(standalone.exercises, editor.exercises)
    for (const run of [standalone, editor]) {
      device(run)
      assert(run.passed && run.workers === 1)
      const [start, edit, worker, dim, back, reset] = run.frames
      assert.deepEqual(
        run.frames.map((f) => f.backend),
        [api, api, 'cpu', 'cpu', api, api],
      )
      assert.notEqual(start.hash, edit.hash)
      assert.notEqual(start.source, edit.source)
      assert.notEqual(worker.hash, dim.hash)
      assert.equal(edit.hash, back.hash)
      for (const r of [worker, dim, back]) {
        assert.equal(r.source, edit.source)
        assert.equal(r.view, edit.view)
      }
      for (const key of ['source', 'view', 'hash']) assert.equal(start[key], reset[key])
      const labels = ['wave', 'mute', 'mist', ...(shot === 2 ? ['warm'] : [])]
      assert.equal(run.exercises.length, 2 * labels.length)
      for (const [i, label] of labels.entries()) {
        const base = i < 2 ? start : dim
        const change = run.exercises[2 * i],
          restore = run.exercises[2 * i + 1]
        assert.equal(change.label, label)
        assert.notEqual(change.hash, base.hash)
        assert.equal(change.source !== base.source, label === 'wave')
        assert.equal(change.view !== base.view, i < 2)
        assert.deepEqual(restore, { ...base, label: label + '-reset' })
      }
      hostChecks++
    }
  }
assert.equal(versions.size, 1)
assert.equal(builds.size, 1)
assert.match([...builds][0], /^[0-9a-f]{64}$/)
console.log(
  JSON.stringify(
    {
      suites: Object.fromEntries(Object.entries(regression.suites).map(([k, v]) => [k, v.pass])),
      catalogEntries: listed.size,
      chrome: [...versions][0],
      deviceBundle: [...builds][0],
      hostChecks,
      browserJobs,
      lensMaxErrorM: Math.max(...lens.map((l) => l.maxErrorM)),
      maxAnalyticRelativeError: Math.max(...errorsByChannel),
      independentD06: [control.indirect.lower, control.indirect.upper],
      fixedRaysPerBackend: a.filter((r) => r.api === 'cpu').reduce((sum, r) => sum + r.interior, 0),
      maxDistanceRatio: Math.max(...a.map((r) => r.maxRatio)),
      channelPeak: peak,
      aperturesPerBackend: 78140,
      maxCastPx: Math.max(...c.boundaries.map((v) => v.shadow)),
      maxOutlinePx: Math.max(...c.boundaries.map((v) => v.silhouette)),
      maxSplitNRMSE: Math.max(...Object.values(radiance.split).map((r) => r.nrmse)),
      maxNRMSE: Math.max(...Object.values(radiance.grouped).map((r) => r.rows[2].nrmse)),
      maxAbsBias: Math.max(...Object.values(radiance.grouped).map((r) => Math.abs(r.rows[2].bias))),
      previousMisses: Object.keys(radiance.uniform).filter((k) => !radiance.uniform[k].pass),
      recoveredViews: f.records.length,
      editCount,
      publishedStills: Object.keys(stills).length,
      mutations: faults.length,
      timeErrorS: sensors.maxS,
      positionErrorM: sensors.maxM,
      movingPreviewFrames: moving.reduce((n, r) => n + r.motion.frames.length, 0),
    },
    null,
    2,
  ),
)
