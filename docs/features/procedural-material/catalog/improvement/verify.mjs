// Read-only cross-check. This validates the 04 evidence, never awards independent acceptance.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { hash, lines, read } from './reference.mjs'
import { observerProgram } from './observer-program.mjs'
import { candidate, manifest } from './acceptance.mjs'
import { extras, targets } from '../design.mjs'
const file = (name) => new URL(name, import.meta.url)
const json = (name) => read(file(name + '.json'))
const raw = (name) => readFileSync(file(name))
const log = (name) => lines(name + '.jsonl')
const partial = process.argv.includes('--base')
const eq = (a, b, note) => assert.deepEqual(a, b, note)
const by = (a, key = (r) => r.id) => {
  const map = new Map(a.map((r) => [key(r), r]))
  assert.equal(map.size, a.length)
  return map
}
const keys = (map) => [...map.keys()].sort()
const counts = (a, f) => Object.fromEntries([...Map.groupBy(a, f)].map(([k, v]) => [k, v.length]))
const round = (x) => +x.toFixed(4)
const rank = (a, p) => a.toSorted((x, y) => x - y)[Math.ceil(a.length * p) - 1]
const middle = (a) => rank(a, 0.5)
const p95 = (a) => rank(a, 0.95)
const apis = ['webgpu', 'webgl2']
const subset = targets.map((r) => r[0]).sort()
const extensions = extras.map((r) => r[1]).sort()
const all = [...subset, ...extensions].sort()
eq(
  [
    subset.length,
    extensions.length,
    new Set(all).size,
    new Set(targets.map((x) => x[2])).size,
    new Set(targets.map((x) => x[3])).size,
    new Set(extras.map((x) => x[0])).size,
  ],
  [878, 25, 903, 47, 148, 6],
)
const graphs = log('frozen-graphs')
const stages = by(graphs, (r) => r.stage + '/' + r.name)
assert.equal(stages.size, 1994)
const rev = json('bytes').catalogRevision
const pins = by(log('source'))
const baseline = by(log('before/bands'))
const measured = by(log('after'))
const final = graphs.filter((r) => r.stage === 'final')
const roster = log('../replay')
const bundle = json('bundle-check')
eq(
  [final.length, roster.length, rev, hash(JSON.stringify(final)), hash(JSON.stringify(roster))],
  [997, 972, bundle.revision, bundle.graphs, bundle.replay],
)
eq(hash(raw('frozen-graphs.jsonl')), json('reproduction').sha256)
eq(keys(pins), subset)
eq(keys(measured), all)
eq(keys(baseline), subset)
for (const name of [
  'parameters',
  'adjustments',
  'ablation',
  'seeds',
  'native-source',
  '../development-observations',
])
  eq(keys(by(log(name))), subset, name)
for (const r of measured.values()) {
  const g = stages.get('final/' + r.id)
  assert.equal(g.digest, r.digest, r.id)
  if (pins.has(r.id)) {
    assert.equal(g.sha256, r.raw)
    eq(baseline.get(r.id).reference, r.reference)
    eq(baseline.get(r.id).shape, r.shape)
    assert.ok(pins.get(r.id).extentM.every((x) => x > 0 && Number.isFinite(x)))
  } else eq(r.status, 'incomplete')
}
const factory = by(roster, (r) => [r.id, r.variant].join('/'))
for (const p of roster) {
  assert.equal(p.status, 'pass')
  assert.ok(stages.has('final/' + p.id + (p.variant ? '~' + p.variant : '')))
}
const response = log('response')
const affected = new Set(response.map((r) => measured.get(r.id).family))
eq([response.length, affected.size], [91, 30])
for (const r of response) eq(measured.get(r.id).stage === 'D', r.adopted, r.id)
for (const r of log('retained')) eq(measured.get(r.id).stage, 'retained')
const released = [...measured.values()].filter((r) => r.measurement)
const summary = json('report')
eq(
  counts(released, (r) => r.measurement.status),
  summary.chosen.status,
)
eq(
  counts(released, (r) => r.primary.result),
  summary.primary,
)
assert.equal(released.length, 878)
execFileSync(process.execPath, [fileURLToPath(file('rank.mjs')), '--verify'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
eq(json('rank').firstOpponentCorrections, summary.colorRecovery.restored)
const seeds = log('seeds')
for (const r of seeds) {
  assert.equal(stages.get('final/' + r.id).key, r.key)
  eq(
    r.samples.map((s) => s.seed),
    [23, 37, 43, 59, 71],
  )
}
eq(
  [
    seeds.flatMap((r) => r.samples).length,
    seeds.filter((r) => r.samples.every((s) => s.status === 'pass')).length,
  ],
  [json('seed-report').count, json('seed-report').allPass],
)
const run = log('../device-observations')
const native = by(log('native-source'))
const compact = log('native-observations')
assert.equal(compact.length, 3512)
for (const api of apis) {
  const list = run.filter((r) => r.backend === api)
  const coarse = by(list.filter((r) => !r.precision))
  const precise = by(list.filter((r) => r.precision === 'full'))
  eq(keys(coarse), all)
  eq(
    keys(precise),
    keys(coarse).filter((id) => coarse.get(id).errors[3] >= 1e-5),
  )
  const selected = all.map((id) => precise.get(id) ?? coarse.get(id))
  const maxima = [0, 1, 2, 3].map((i) => Math.max(...selected.map((r) => r.errors[i])))
  eq(maxima, json('release').stats[api].max)
  assert.ok(maxima.every((n, i) => n >= 0 && n < (i === 3 ? 1e-5 : 0.002)))
  for (const side of ['before', 'after']) {
    const records = by(compact.filter((r) => r.backend === api && r.side === side))
    eq(keys(records), subset)
    for (const [id, r] of records) {
      const graph = stages.get((side === 'before' ? 'A/' : 'final/') + id)
      const t = native.get(id)
      eq(
        [r.width, r.height, r.extentM, r.digest, r.key, r.revision],
        [t.width, t.height, t.extentM, graph.digest, graph.key, rev],
        id,
      )
    }
  }
}
for (const r of log('view-observations')) {
  eq(r.body, stages.get('final/' + r.id).key)
  eq(r.selected, ['direct', 'baked', 'hybrid', 'direct', 'direct', 'baked', 'hybrid', 'direct'])
}
eq(keys(by(log('view-observations'))), all)
const optics = log('optical-observations'),
  transport = json('optics')
eq([...new Set(optics.map((x) => x.id))].sort(), extensions)
eq(
  keys(by(optics, (x) => [x.id, x.variant].join('/'))),
  keys(factory).filter((k) => extensions.includes(k.split('/')[0])),
)
eq(
  [optics.length, optics.reduce((s, r) => s + r.paths, 0), Math.max(...optics.map((x) => x.defect))],
  [transport.states, transport.channels, transport.maximumEnergyError],
)
assert.ok(optics.every((x) => x.remaining <= 0.005 && x.measurements.length === 5 && x.paths === 115))
const analytic = json('optical-controls')
eq([analytic.targets, analytic.observations, analytic.failed], [37, 16386, 0])
eq(
  analytic.gem.map((record) => record.thresholdCrossings),
  [46, 46, 46],
)
execFileSync(process.execPath, [
  '--import',
  'tsx',
  fileURLToPath(file('optical-controls.mts')),
  'verify',
])
eq(
  log('recovery').map((x) => [x.backend, x.losses, x.restored]),
  apis.map((k) => [k, 1, true]),
)
const windows = json('windows')
const windowBytes = raw('windows.tsv')
eq(hash(windowBytes), windows.sha256)
const [head, ...samples] = windowBytes.toString().trimEnd().split('\n')
eq(head.split('\t'), [
  'name',
  'spanM',
  'maxMip',
  'rangeErrorM',
  'from2kPixels',
  'from4kPixels',
  'from2kPeak',
  'from4kPeak',
])
const zoom = samples.map((line) => {
  const [name, ...values] = line.split('\t')
  const [span, mip, height, low, medium, peak, peak4] = values.map(Number)
  assert.ok(
    values.length === 7 &&
      span > 0 &&
      [span, mip, height, peak, peak4].every((x) => Number.isFinite(x) && x >= 0),
  )
  for (const [n, hi] of [
    [low, peak],
    [medium, peak4],
  ]) {
    assert.ok(Number.isInteger(n) && n >= 0 && n <= 256 && hi <= 255)
    eq(n > 0, hi > 2)
  }
  return { name, span, mip, height, low, medium }
})
eq(
  zoom.map((v) => v.name),
  roster.map((r) => r.id + (r.variant ? '~' + r.variant : '')),
)
eq(
  [windows.keys, windows.compared, windows.shiftedPixels],
  [roster.length, roster.length * 256, roster.length * 64],
)
eq(windows.maxMip, Math.max(...zoom.map((v) => v.mip)))
eq(windows.maxHeightErrorM, Math.max(...zoom.map((v) => v.height)))
for (const [k, values] of [
  ['low', windows.vs2k],
  ['medium', windows.vs4k],
]) {
  eq(values.any, zoom.filter((v) => v[k]).length)
  eq(
    values.pixels,
    zoom.reduce((s, v) => s + v[k], 0),
  )
}
const walk = json('walk-coats')
for (const key of ['local', 'assigned']) {
  eq([walk[key].leftRing, walk[key].elsewhere], [0, 0])
  assert.ok(walk[key].rightRing > 0)
}
assert.ok(walk.restoredByteForByte && walk.shared.leftRing > 0 && walk.shared.rightRing > 0)
const opened = json('inspection-offline')
assert.ok(opened.offline && opened.concrete.detail2048 > opened.concrete.detail256)
eq([opened.undo, opened.cameraReset, opened.lightReset, opened.concrete.restored], [0, 0, 0, 0])
const timing = json('timing')
const missed = { before: 0, after: 0 }
let valid = 0
for (const side of ['before', 'after']) {
  for (const api of apis) {
    for (const scene of ['legacy', 'oak', 'wear', 'pane', 'bottle', 'skin']) {
      const observed = timing.workloads[side][scene + '/' + api]
      const rawInputs = [1, 2, 3].map((i) => json('timing/' + side + '/' + scene + '-' + api + '-' + i))
      for (const [name, [lo, hi]] of Object.entries({
        still: [0, 120],
        movement: [120, 360],
        inputs: [360, 480],
        return: [480, 600],
      })) {
        const phases = rawInputs.map((o) => o.frames.slice(lo, hi))
        for (const channel of ['interval', 'cpu'])
          eq(
            round(middle(phases.map((frames) => p95(frames.map((f) => f[channel]))))),
            observed.phases[name][channel],
            name + '/' + channel,
          )
      }
      const validGPU = []
      for (const [i, r] of rawInputs.entries()) {
        eq(
          [r.backend, r.work, r.size, r.warm, r.frames.length, r.edits.length],
          [api, scene, [1920, 1080], 120, 600, 30],
        )
        assert.ok(r.info.atlasBytes <= 67108864)
        const v = r.frames
          .filter((f) => f.missing === undefined && Number.isFinite(f.gpu))
          .map((f) => f.gpu)
        const rejected = r.frames.filter((f) => f.missing !== undefined)
        assert.ok(rejected.every((f) => f.gpu === null && f.missing === 'saturated'))
        eq(v.length + rejected.length, 600)
        missed[side] += rejected.length
        eq(v.length, observed.valid[i])
        valid += v.length
        if (v.length >= 570) validGPU.push(p95(v))
      }
      eq(observed.values.gpu, validGPU.length === 3 ? round(middle(validGPU)) : null, scene + '/' + api)
      eq(
        observed.values.interval,
        round(middle(rawInputs.map((o) => p95(o.frames.map((f) => f.interval))))),
        scene + '/' + api,
      )
    }
    const panel = json((side === 'before' ? 'before/' : '') + 'sphere-' + api)
    eq(panel.observations.length, 3)
    for (const o of panel.observations) eq([o.frames.length, o.edits.length], [600, 30])
    for (const key of ['first', 'complete'])
      eq(
        round(middle(panel.observations.map((o) => p95(o.edits.map((x) => x[key]))))),
        timing.preview[side][api].values[key],
      )
  }
}
eq(valid, timing.counts.valid)
eq(missed, { before: 19, after: 626 })
eq(json('gates'), manifest())
assert.equal(json('gates').status, 'incomplete')
// A matching retry does not erase an unequal first replay.
const replay = json('stage-replay')
eq([replay.seeds, replay.solved, replay.scores.files], [4390, 878, 3704])
eq(
  Object.values(replay.stages).reduce((n, s) => n + s.planes, 0),
  3195,
)
eq(Object.keys(replay.ledgers).length, 14)
const replayDeltas = []
for (const [name, values] of Object.entries(replay.ledgers)) {
  eq(values.first, hash(raw(name)), name)
  eq(values.retry, values.first, name)
  if (values.first !== values.replay) replayDeltas.push(name)
}
eq(replayDeltas, replay.exceptions.length ? ['seeds.jsonl'] : [])
for (const r of replay.exceptions) {
  const seed = log('seeds').find((s) => s.id === r.id)
  eq(seed.key, r.key)
  const original = seed.samples.find((s) => s.seed === r.seed)
  for (const key of ['status', 'emss', 'scores', 'reasons']) eq(r[key], original[key])
  eq(r.primary[0], original.primary)
  eq(r.primary[2], original.primary)
  assert.notEqual(r.sha256[0], r.sha256[1])
  eq(r.primary[1].result, original.primary.result)
  for (const pair of Object.values(r.delta)) assert.notEqual(pair[0], pair[1])
}
const screens = {}
if (!partial) {
  for (const [name, bands] of [
    ['grid-report', false],
    ['bands-report', true],
  ]) {
    const { observer } = await observerProgram(bands)
    eq(observer, json(name).observer, name + ' was measured with a different observer')
  }
  const sheet = json('inspection')
  eq([sheet.cards, sheet.native, sheet.cpuChecks, sheet.offline], [903, 878, 4, true])
  for (const [name, n] of [
    ['portable', 4],
    ['registered', 878],
  ]) {
    const details = json(name + '-browser')
    eq(details.scales, name === 'registered')
    eq(
      [details.subjects, details.lights, details.widths, details.networkReads, details.errors],
      [n, 3, [1440, 390], 0, []],
    )
  }
  for (const backend of ['webgpu', 'webgl2']) {
    const worker = json('worker-recovery-' + backend)
    eq(
      [worker.backend, worker.lost, worker.material, worker.devices],
      [backend, 1, 'catalog.ph.concrete_wall_009@1', [backend, backend]],
    )
    assert.ok(worker.frames.length >= 5)
    for (const f of worker.frames) {
      eq(f.backend, backend)
      eq(f.planes.length, 4)
      f.planes.forEach((v) => assert.match(v, /^[a-f0-9]{64}$/))
    }
    assert.notDeepEqual(worker.frames.at(-2).planes, worker.frames[1].planes)
    eq(worker.frames.at(-1), worker.frames[1])
    const v = json('display-loss-' + backend)
    eq(v.loss, backend === 'webgpu' ? 'destroyed' : 'webglcontextrestored')
    assert.ok(v.calibration > 0.15 && v.checkAfterMs >= 5000)
    eq(v.recovered, v.post > 0.15 && v.refError < 0.001 && v.lightError < 0.001)
    eq(v.graphPreserved, v.before === v.after)
    assert.ok(v.graphPreserved && v.handoff.samples > 24)
    for (const k of ['source', 'catalog']) assert.match(v.handoff[k], /^[a-f0-9]{64}$/)
    screens[backend] = v.recovered
  }
  for (const k of ['workerBuild', 'graph', 'coefficient'])
    eq(json('worker-recovery-webgpu')[k], json('worker-recovery-webgl2')[k])
  const large = log('large-observations')
  const jobs = large.flatMap((batch) => batch.jobs)
  const peaks = json('extremes')
  const planes = ['color', 'normal', 'orm', 'height']
  eq(
    [peaks.revision, peaks.bytesPerPlane, peaks.script, peaks.browser],
    [rev, 2048 * 2048 * 4, hash(raw('large-client.mjs')), large[0].browser],
  )
  const selected = new Set([
    'concrete_wall_009',
    'bark_willow_02',
    'moon_track_02',
    'concrete_debris',
    'aerial_rocks_02',
  ])
  for (const key of planes)
    for (const metric of ['abs', 'max', 'severe'])
      selected.add(
        jobs.reduce((a, b) => (a.channels[key][metric] >= b.channels[key][metric] ? a : b)).input.name,
      )
  eq(keys(by(peaks.results, (r) => r.name)), [...selected].sort())
  // Re-check CPU singleton probes as a part of a different region. This also
  // catches off-by-one UV offsets and applying a second color/normal transform.
  const { bakeMaterial, restoreMaterial } = await import('@everlight/rendering/material')
  const { specimen } = await import('../../../../../examples/rendering/materials/sphere/specimen.ts')
  const { mapsFromTile } = await import('../../../../../examples/rendering/materials/sphere/bake.ts')
  const angleBetween = (a, b) => {
    const v = (x) => x.slice(0, 3).map((c) => c - 127.5)
    const u = v(a),
      w = v(b)
    const cosine = u.reduce((sum, x, i) => sum + x * w[i], 0) / Math.hypot(...u) / Math.hypot(...w)
    return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI
  }
  for (const r of peaks.results) {
    const job = jobs.find((j) => j.input.name === r.name)
    eq([r.key, r.identical], [job.input.key, true])
    eq(
      r.hashes,
      planes.map((k) => job.channels[k].sha),
    )
    const { over1, over5, over30, visible, max } = r.angular
    assert.ok(
      0 <= over30 &&
        over30 <= over5 &&
        over5 <= over1 &&
        over1 <= visible &&
        visible <= 2048 ** 2 &&
        max >= 0 &&
        max <= 180,
    )
    for (const peak of r.maxima) {
      const { x, y, label, component, gpu, gl, cpu } = peak
      assert.ok([x, y].every((v) => Number.isInteger(v) && v >= 0 && v < 2048))
      if (label !== 'angle') {
        eq(peak.value, job.channels[label].max)
        eq(peak.value, Math.abs(gpu[label][component] - gl[label][component]))
      } else {
        eq(peak.value, max)
        assert.ok(Math.abs(max - angleBetween(gpu.normal, gl.normal)) < 0.00001)
      }
      const { original, span, plan } = specimen(job.input.id, job.input.variant)
      eq([hash(JSON.stringify(original)), span], [r.key, job.span])
      const extentM = [span, span]
      const region = {
        x: Math.min(2045, Math.max(0, x - 1)),
        y: Math.min(2045, Math.max(0, y - 1)),
        width: 3,
        height: 3,
      }
      const tile = bakeMaterial(plan.surface, { width: 2048, height: 2048, extentM, samples: 4, region })
      const maps = mapsFromTile(tile, extentM)
      const i = (y - region.y) * 3 + x - region.x
      for (const k of ['color', 'normal', 'orm'])
        eq(Array.from(maps[k].slice(i * 4, i * 4 + 4)), cpu[k], r.name + '/' + label)
      eq(restoreMaterial(tile, i).heightM, cpu.heightM)
      for (const [j, v] of [gpu, gl].entries()) {
        const [low, high] = job.rangeM[j]
        eq(peak.deltaM[j], low + (v.height[0] / 255) * (high - low) - cpu.heightM)
        if (peak.angle) assert.ok(Math.abs(peak.angle[j] - angleBetween(cpu.normal, v.normal)) < 0.00001)
      }
    }
  }
  const pages = log('window-pages')
  eq(
    pages.map((r) => r.name),
    [
      'concrete_wall_009',
      'rocky_terrain_03',
      'bark_willow_02',
      'moon_track_02',
      'concrete_debris',
      'aerial_rocks_02',
      'brick_wall_11',
    ],
  )
  for (const r of pages) {
    eq(r.key, stages.get('final/' + r.name).key)
    eq(
      [r.resolution, r.side, r.offset, r.samples, r.all.n, r.core.n],
      [8192, 512, 256, 4, 131072, 63140],
    )
    eq([r.x, r.y], [windows.x - 248, windows.y - 248])
    eq(+r.spanM.toPrecision(7), zoom.find((z) => z.name === r.name).span)
    eq(
      r.source.map((tile) => tile.length),
      [4, 4],
    )
    r.source.flat().forEach((sha) => assert.match(sha, /^[a-f0-9]{64}$/))
    const maxError = r.rangeM.reduce((a, [low, high]) => a + (high - low) / 510, 0)
    for (const state of [r.all, r.core]) {
      assert.ok(
        0 <= state.medianM &&
          state.medianM <= state.p95M &&
          state.p95M <= state.maxM &&
          state.maxM <= maxError + 1e-12,
      )
    }
  }
  const restarted = log('restart-observations')
  eq(json('restart').observationHash, hash(raw('restart-observations.jsonl')))
  eq(keys(by(restarted, (r) => [r.id, r.variant].join('/'))), keys(factory))
  for (const x of restarted) {
    const base = factory.get([x.id, x.variant].join('/'))
    eq([base.sample, base.digest], [x.before, x.digest])
    assert.notEqual(x.digest, x.derived)
  }
  for (const name of [
    'negative',
    'grid-report',
    'cpu-controls',
    'impact',
    'bands-report',
    'timing-bounds',
    'large-report',
  ])
    execFileSync(process.execPath, [fileURLToPath(file(name + '.mjs')), 'offline'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  for (const file of ['grid-report', 'impact', 'bands-report', 'large-report', 'archives'])
    eq(json(file).revision, rev)
  eq([json('large-report').subjects, json('large-report').jobs], [903, 1944])
  eq([json('archives').library.files, json('archives').preview.files], [973, 905])
  eq(
    [json('grid-report').count, json('negative-report').all.n, json('cpu-controls').comparisons],
    [878, 878, 96],
  )
}
console.log(
  JSON.stringify({
    scope: partial ? 'base evidence only' : '04 cross-check',
    revision: rev,
    candidate,
    catalog: all.length,
    published: roster.length,
    graphs: graphs.length,
    lowResolution: run.length,
    nativeNormals: compact.length,
    validQueries: valid,
    quality128: summary.chosen.status,
    quality1k: partial ? undefined : json('grid-report').backend.webgpu.after.pass,
    displayRecovered: partial ? undefined : screens,
    initialReplayDelta: replayDeltas,
    independentAcceptance: 'incomplete',
  }),
)
