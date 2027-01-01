// Compact an immutable five-run cut. The raw logs, V8 trace and all PNGs stay in artifacts.
// Run the scoring script on the exported evidence without a GPU or the original checkout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { residency } from './residency-probe.mjs'
import { verifyFixtures } from './protocol.mjs'

const series = process.argv[2]
assert.match(series, /^(base|c[123])$/)
const data = 'artifacts/virtualized-field/04/'
const dir = data + series
const docs = 'docs/features/virtualized-field/evidence/04'
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const manifest = read(dir + '/manifest.json')
const base = read(data + 'base/manifest.json')
verifyFixtures(series, base.fixtures, manifest.fixtures)
for (const [path, h] of Object.entries(manifest.checks ?? {})) assert.equal(sha(path), h, path)
const changed = Object.keys({ ...base.inputs, ...manifest.inputs }).filter(
  (k) => base.inputs[k] !== manifest.inputs[k],
)
const pick = (a, keys) => Object.fromEntries(keys.map((key) => [key, a[key]]))
const peak = (list, read) => Math.max(...list.map(read))
const runData = []
const inputs = {}
for (let run = 1; run <= 5; run++) {
  const here = join(dir, String(run))
  const log = (name) => read(join(here, name + '.log'))
  const marker = here + '/completed.json'
  const { paths, passed, peaks, files, ...ids } = read(marker)
  assert.deepEqual(ids, { series, run })
  for (const [file, digest] of Object.entries(files)) assert.equal(sha(file), digest, file)
  const replay = log('replay')
  const gpu = log('hardware')
  assert.deepEqual(paths, gpu.paths)
  assert.ok(gpu.referenceProfile)
  assert.equal(replay.stage, series)
  assert.equal(replay.run, run)
  for (const group of [replay.inputSha256, gpu.revision.inputs])
    for (const [p, h] of Object.entries(group)) {
      assert.equal(manifest.inputs[p] ?? manifest.fixtures[p], h, p)
      inputs[p] = h
    }
  const memory = read(here + '/residency.json')
  assert.deepEqual(peaks, residency(readFileSync(here + '/trace.log', 'utf8'), memory))
  const host = replay.host
  assert.equal(gpu.revision.cpu, host.cpu)
  assert.equal(gpu.revision.power, host.power)
  assert.equal(gpu.revision.threads, host.logicalCpus)
  assert.equal(gpu.revision.base, manifest.base)
  const raw = {
    cpu: replay.cpu.frameMs.samples,
    worker: replay.worker.frameMs.samples,
    transport: replay.cpu.framesWithTransportMs.samples,
    particles: replay.scale[0].stepMs.samples,
  }
  const machine = { ...host, chrome: gpu.build.chrome }
  const cpu = {}
  for (const path of ['cpu', 'worker']) {
    const pathRun = replay[path]
    assert.equal(pathRun.warmupFrameMs.n, 120)
    assert.deepEqual(
      pathRun.frameMs.samples.filter((_, i) => i % 3 === 2),
      pathRun.framesWithTransportMs.samples,
    )
    assert.equal(pathRun.reentryMs, pathRun.frameMs.samples[300])
    for (const key of ['stateSha256', 'displaySha256']) assert.equal(memory[path][key], pathRun[key])
    cpu[path] = {
      ...pick(pathRun, [
        'stateSha256',
        'displaySha256',
        'maxResidualKg',
        'maxImageError',
        'workers',
        'workerCalls',
        'reentryMs',
        'reentryFrames',
        'editMs',
        'invalidUnit',
        'peakRss',
        'prepareMs',
        'resetMs',
        'pool',
      ]),
      peak: peaks[path],
      transferBytes: pathRun.transferBytes.max,
      transferCount: pathRun.transferBytes.samples.filter((n) => n > 0).length,
      stages: {
        transport: pathRun.transportOnlyMs.samples,
        ...Object.fromEntries(Object.entries(pathRun.stagesMs).map(([k, v]) => [k, v.samples])),
      },
    }
  }
  const devices = {}
  for (const [index, api] of ['webgpu', 'webgl2'].entries()) {
    const quality = read(paths[index] + '/report.json')
    const m = read(paths[index + 2] + '/report.json')
    const { reports, adapter, peakResourceBytes, maxHostUploadBytes, hostPeak } = m
    const { quality: checks, measure } = gpu[api]
    assert.equal(adapter, quality.adapter)
    assert.equal(adapter, gpu[api].adapter)
    assert.equal(m.host.arch, host.arch)
    assert.equal(m.host.os, host.platform)
    assert.equal(m.host.release, host.release)
    machine[api] = adapter
    raw[api] = reports.map((f) => f.elapsed)
    const cuts = reports.map((f) => f.hostMemory)
    for (const cut of cuts)
      for (const k of ['usedSize', 'backingStorageSize', 'embedderHeapUsedSize'])
        assert.ok(Number.isSafeInteger(cut[k]) && cut[k] >= 0, k)
    const cdp = peak(cuts, (c) => c.usedSize + c.backingStorageSize + c.embedderHeapUsedSize)
    const step = index + 1
    const edit = reports.filter((f) => f.tick === 450 || f.tick === 450 + step)
    const timings = quality.diagnostics
      .filter((f) => f.openMs !== undefined)
      .map((f) => pick(f, ['stage', 'openMs', 'firstSubmissionMs']))
    devices[api] = {
      at: m.host.at,
      setupMs: m.setupMs,
      timings,
      ticks: m.ticks,
      readbacks: m.readbacks,
      peakResourceBytes,
      maxHostUploadBytes,
      hostPeak,
      cdp,
      bytes: Math.max(hostPeak, cdp) + peakResourceBytes + maxHostUploadBytes,
      reentry: measure.reentry,
      editMs: edit.map((f) => f.elapsed),
      quality: checks,
      source: quality.unchangedSources,
      paths: [paths[index], paths[index + 2]],
      uploadSeries: reports.map((f) => f.hostUploadBytes),
    }
  }
  const offline = log('offline')
  offline.bytes = peak(offline.cuts, (c) => c.heap) + peak(offline.cuts, (c) => c.external)
  const images = {}
  for (const [api, folder] of Object.entries({
    webgpu: paths[0],
    webgl2: paths[1],
    offline: offline.root,
  })) {
    const prefix = folder + '/'
    const png = Object.entries(files).filter(([p]) => p.startsWith(prefix) && p.endsWith('.png'))
    assert.equal(png.length, api === 'offline' ? 4 : 52)
    for (const [p, h] of png) images[api + '/' + p.slice(prefix.length)] = h
  }
  const scale = replay.scale.map(({ warmupMs, stepMs, ...rest }) => ({
    ...rest,
    warmup: warmupMs?.length,
    steps: stepMs?.n,
  }))
  runData.push({
    series,
    run,
    passed,
    at: replay.date,
    marker: sha(marker),
    images,
    machine,
    raw,
    cpu,
    devices,
    cold: replay.cold,
    offline,
    scale,
    profile: replay.profile,
  })
}
const changes = Object.fromEntries(changed.map((k) => [k, [base.inputs[k], manifest.inputs[k]]]))
const evidence = {
  series,
  base: manifest.base,
  manifest: sha(dir + '/manifest.json'),
  fixtures: manifest.fixtures,
  checks: manifest.checks,
  inputs,
  cases: manifest.inputs['docs/features/virtualized-field/acceptance.cases.json'],
  changes,
  runs: runData,
}
mkdirSync(docs, { recursive: true })
writeFileSync(docs + '/' + series + '.json', JSON.stringify(evidence) + '\n')
console.log(
  series,
  changes,
  runData.map((r) => r.passed),
)
