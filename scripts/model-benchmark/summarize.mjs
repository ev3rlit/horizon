// Private, judge-only evidence. No model, cost, report or hidden key belongs in the ballot.
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { maps } from './maps.mjs'
const dir = resolve(process.argv[2], 'private')
const read = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
const has = (name) => existsSync(join(dir, name))
// Additional size and resource indicators, alongside the plan/binding checks at replay.
function inspectPayload(document) {
  let longestString = 0,
    longestNumericArray = 0
  function scan(value) {
    if (typeof value === 'string') longestString = Math.max(longestString, value.length)
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value) && value.every((x) => typeof x === 'number'))
      longestNumericArray = Math.max(longestNumericArray, value.length)
    Object.values(value).forEach(scan)
  }
  scan(document)
  const resourceMarker = /imageMask|file:\/\/|\.(png|jpg|webp)\b|https?:\/\/|data:image\//i.test(
    JSON.stringify(document),
  )
  return {
    longestString,
    longestNumericArray,
    resourceMarker,
    bindings: document.bundle.graph.source.bindings.length,
  }
}
const { ids } = read('assignment.json')
const plan = read('frozen.json')
const order = read('order.json')
const range = (values) => {
  const a = values.toSorted((a, b) => a - b)
  if (!a.length) return null
  return { n: a.length, median: a[Math.floor(a.length / 2)], min: a[0], max: a.at(-1) }
}
function profile(samples) {
  return {
    ms: range(samples.map((r) => r.executeMs)),
    ...Object.fromEntries(
      ['dispatches', 'modules', 'pipelines'].map((m) => [m, samples.map((r) => r[m])]),
    ),
  }
}
function deviceResults(item) {
  const gpu = read(item + '/gpu/replay.json'),
    d = gpu.gpu[0],
    parity = {}
  for (const key of Object.keys(gpu.captures)) {
    if (!has(item + '/maps/' + key + '.f32')) continue
    const cpuData = maps(join(dir, item, 'maps', key + '.f32')),
      gpuData = maps(join(dir, item, 'gpu', key + '.f32'))
    const errors = {}
    for (const name of ['color', 'height', 'normal', 'roughness', 'ao', 'metallic']) {
      const a = cpuData[name],
        b = gpuData[name]
      assert.equal(a.length, b.length)
      let max = 0,
        sum = 0
      for (let i = 0; i < a.length; i++) {
        const distance = Math.abs(a[i] - b[i])
        max = Math.max(max, distance)
        sum += distance * distance
      }
      errors[name] = { max, rms: Math.sqrt(sum / a.length) }
    }
    parity[key] = errors
  }
  return {
    vendor: d.vendor,
    architecture: d.architecture,
    readyMs: d.readyMs,
    atReady: d.startState,
    first: d.runs[0],
    changed: profile(d.runs.filter((r, i) => i && r.offset !== d.runs[i - 1].offset)),
    repeated: profile(d.runs.filter((r, i) => i && r.offset === d.runs[i - 1].offset)),
    bytesPerResult: d.bytes,
    parity,
  }
}
function observation(file) {
  const r = read(file)
  return {
    heightWidthMm: r.heightWidthMm,
    roughness: r.roughnessQ,
    medianRgb: r.rgbQ.map((q) => q[1]),
    lumaSD: r.lumaSD,
    medianSlope: r.slopeQ[1],
    medianTilt: r.tiltDegQ[1],
    correlations: r.correlations,
    componentsPerM2: r.components.map((s) => s.perM2),
    medianDiameterMm: r.components.map((s) => s.diameterMm[1]),
    height: r.height.sd,
    luminance: r.luminance.sd,
  }
}
assert.equal(new Set(order.map((x) => x.dir)).size, plan.conditions.length)
const records = []
for (const row of order) {
  const c = plan.conditions.find((c) => c.id === row.id)
  assert.ok(c.model === row.model && c.effort === row.effort)
  const item = row.dir
  const blind = Object.keys(ids).find((k) => ids[k] === item)
  if (!blind) {
    records.push({ ...row, status: 'unavailable' })
    continue
  }
  const directory = join(dir, item, 'submission')
  const file = join(directory, 'final.json')
  const raw = readFileSync(file)
  const doc = JSON.parse(raw)
  const payloadInspection = inspectPayload(doc)
  assert.equal(payloadInspection.resourceMarker, false)
  assert.equal(payloadInspection.bindings, 0)
  const report = join(directory, 'report.md')
  const replay = read(item + '/maps/replay.json')
  const initial = has(item + '/first/replay.json') ? read(item + '/first/replay.json') : null
  const hash = createHash('sha256').update(raw).digest('hex')
  assert.equal(hash, readFileSync(join(dir, item, 'sha256'), 'utf8').trim())
  assert.equal(replay.digest, doc.bundle.digest)
  assert.equal(replay.mode, 'cpu')
  const samples = Object.keys(replay.captures)
  assert.equal(samples.length, replay.base === null ? 3 : 5)
  const statistics = Object.fromEntries(
    samples.map((k) => [k, observation(item + '/maps/' + k + '.json')]),
  )
  const initialComparison = {}
  if (['03', '04'].includes(plan.round)) {
    const kind = plan.round === '04' ? 'denim' : 'wall'
    statistics['512-0'][kind] = read(item + '/maps/' + kind + '.json')
    if (initial) {
      const first = read(item + '/first/' + kind + '.json')
      const last = statistics['512-0'][kind]
      assert.deepEqual(first.target, last.target)
      for (const key of Object.keys(first.delta)) {
        if (first.delta[key] == null || last.delta[key] == null) continue
        const before = Math.abs(first.delta[key]),
          after = Math.abs(last.delta[key])
        initialComparison[kind + '.' + key] = {
          initial: before,
          final: after,
          reduction: before - after,
        }
      }
    }
  }
  if (['02', '03', '04'].includes(plan.round)) {
    const pattern = (folder) => {
      const channels = read(item + '/' + folder + '/pattern.json')
      assert.equal(channels.side, 512)
      return { luma: channels.luma.vsReference, height: channels.height.vsReference }
    }
    statistics['512-0'].pattern = pattern('maps')
    if (initial) {
      const start = pattern('first')
      for (const key of ['luma', 'height'])
        for (const [metric, final] of Object.entries(statistics['512-0'].pattern[key])) {
          const before = start[key][metric]
          if (Number.isFinite(before) && Number.isFinite(final))
            initialComparison['pattern.' + key + '.' + metric] = {
              initial: before,
              final,
              reduction: before - final,
            }
        }
    }
  }
  const appearance = read(item + '/maps/appearance.json')
  assert.equal(appearance.length, 3)
  assert.ok(appearance.every((x) => x.state === 'ok'))
  if (initial) {
    const f = read(item + '/first/512-0.diff.json'),
      g = read(item + '/maps/512-0.diff.json')
    for (const [name, r] of Object.entries(g)) {
      if (f[name]?.distance == null || r.distance == null) continue
      initialComparison[name] = {
        initial: f[name].distance,
        final: r.distance,
        reduction: f[name].distance - r.distance,
      }
    }
    writeFileSync(join(dir, item, 'changes.json'), JSON.stringify(initialComparison, null, 2))
  }
  const evidence = has(item + '/record.json') ? read(item + '/record.json') : null
  const cost = {
    candidateEvidence: evidence,
    finalMtime: statSync(file).mtime.toISOString(),
    report: existsSync(report) ? item + '/submission/report.md' : null,
    envelopeBytes: raw.length,
    bundleBytes: replay.bytes,
    renderBytes: Buffer.byteLength(JSON.stringify(doc.render)),
    steps: replay.steps,
    cpuRun: replay.captures,
    maxNodeRssKiB: replay.maxRssKiB,
    device: has(item + '/gpu/replay.json') ? deviceResults(item) : null,
    tokens: null,
    gpuPeakBytes: null,
    driverCompiles: null,
  }
  records.push({
    ...row,
    status: 'replayed',
    payloadInspection,
    blind,
    sha256: hash,
    cost,
    initial: initial ? observation(item + '/first/512-0.json') : null,
    sameAsFirst: initial ? initial.digest === replay.digest : null,
    statistics,
    appearance,
  })
}
assert.equal(new Set(records.filter((r) => r.sha256).map((x) => x.blind)).size, Object.keys(ids).length)
const output = {
  version: 1,
  engine: plan.engineCommit,
  skill: plan.skillDigest,
  reference: observation('reference/512-0.json'),
  records,
}
writeFileSync(join(dir, 'results.json'), JSON.stringify(output, null, 2), { mode: 0o600 })
console.log(
  records.length,
  'runs;',
  records.filter((r) => r.sha256).length,
  'submissions replayed;',
  records.filter((r) => r.cost?.device).length,
  'device profiles',
)
