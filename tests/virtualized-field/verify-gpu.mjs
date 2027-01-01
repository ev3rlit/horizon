// Read saved A4.4/A4.5 artefacts only. Budget overruns are reported separately from invalid evidence.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import cases from '../../docs/features/virtualized-field/acceptance.cases.json' with { type: 'json' }

const { profile, scale } = cases
const [width, height] = profile.viewport
const paths = process.argv.slice(2)
assert.equal(
  paths.length,
  4,
  'Expected webgpu-quality webgl2-quality webgpu-measure webgl2-measure directories',
)
const apis = ['webgpu', 'webgl2']
const stages = ['before', 'restored']
const inputs = ['fixed', 'asymmetric']
const counts = [scale.representatives, scale.representatives / 2]
const mib = 2 ** 20
const nonnegative = (v) => Number.isFinite(v) && v >= 0
let build, revision, sources
function read(dir, api, action) {
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
  const { host, adapter } = report
  assert.equal(host.api, api, dir)
  assert.equal(host.action, action, dir)
  assert.ok(
    typeof adapter === 'string' &&
      adapter.trim() &&
      !/recording|swiftshader|software|llvmpipe|fallback|lavapipe|unknown|mock|cpu/i.test(adapter),
    dir,
  )
  const { chrome, os, arch, release } = host
  assert.match(chrome, /^\d+(\.\d+){3}$/)
  assert.ok(os && arch && release && Number.isFinite(Date.parse(host.at)), dir)
  build ??= { chrome, os, arch, release }
  assert.deepEqual({ chrome, os, arch, release }, build, dir)
  const signature = {
    base: host.base,
    inputs: host.inputSha256,
    cpu: host.cpu,
    power: host.power,
    threads: host.threads,
  }
  revision ??= signature
  assert.deepEqual(signature, revision, 'Input or hardware changed between runs')
  assert.ok(Object.keys(signature.inputs).length > 0)
  return report
}

function image(dir, key) {
  const file = join(dir, key + '.png')
  const png = PNG.sync.read(readFileSync(file))
  assert.deepEqual([png.width, png.height], [width, height], file)
  return png.data
}

// Raw error tolerances apply to pre-display floats. Saved PNGs add 8-bit quantization.
// Every X column contains four complete repeats of 1..8 percent density.
function checkOpticalPixels(data, input) {
  let max = 0
  for (let row = 0; row < height; row++) {
    const y = 31 - Math.floor(((2 * row + 1) * 32 - 1) / (2 * height))
    for (let x = 0; x < width; x++) {
      const z = Math.floor(((x + 0.5) * 32) / width)
      const expected = Math.exp(-1.44 * (input === 'fixed' ? 1 : (1 + y + 2 * z) / 96))
      const p = (row * width + x) * 4
      for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(data[p + c] / 255 - expected))
    }
  }
  assert.ok(max <= 0.005 + 0.5 / 255, 'Optical PNG disagrees with independent reference')
  return max
}
function recovery(dir, { interventions, unchangedSources, shadows }) {
  sources ??= unchangedSources
  assert.deepEqual(unchangedSources, sources)
  assert.equal(new Set(sources).size, 2)
  assert.equal(interventions.length, stages.length)
  for (const [i, intervention] of interventions.entries()) {
    assert.equal(intervention.stage, stages[i])
    assert.ok(intervention.originalLimit > intervention.injectedLimit)
    assert.equal(intervention.accepted, 2)
    assert.deepEqual(
      intervention.attempts,
      ['render.sampleCapacity', 'render.authority'].map((reason) => ({
        reason,
        writes: 0,
        presents: 0,
      })),
    )
    assert.ok(intervention.restored.maximum <= 0.005 && intervention.restored.mean <= 0.001)
  }
  assert.equal(shadows.length, 6)
  const shift = []
  for (const [i, atUs] of [0, 2_000_000].entries()) {
    const group = shadows.filter((r) => r.atUs === atUs)
    assert.deepEqual(
      group.map((r) => r.label),
      ['near', 'far', 'return'],
    )
    assert.equal(new Set(group.map((r) => r.revision)).size, 1)
    const left = 400 + i * 80
    for (const row of group) {
      assert.deepEqual([row.start, row.end], [left, left + 320])
      assert.ok(row.temporal <= 0.005)
      for (const error of [row.transmission, row.direct])
        assert.ok(error.maximum <= 0.005 && error.mean <= 0.001)
    }
    for (const style of ['agx', 'linear']) {
      const [a, b, c] = group.map((r) => image(dir, 'shadow-' + i + '-' + r.label + '-' + style))
      assert.ok(a.equals(b) && a.equals(c), 'Shadow changed on camera switch')
      const dark = a[left * 4],
        light = a[0]
      assert.ok(dark < light)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const v = x >= left && x < left + 320 ? dark : light
          const p = (y * width + x) * 4
          for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[p + k] - v) <= 1, 'Unexpected shadow seam')
        }
    }
    shift.push([left, left + 320])
  }
  return {
    refusals: interventions.flatMap((r) => r.attempts).length,
    shadowEdges: shift,
    maxTemporal: Math.max(...shadows.map((r) => r.temporal)),
  }
}
function quality(dir, report) {
  const { diagnostics } = report
  const rows = diagnostics.filter((d) => inputs.includes(d.input))
  assert.equal(rows.length, 8)
  const errors = {}
  for (const channel of ['transmission', 'direct']) {
    for (const row of rows) {
      const { maximum, mean } = row[channel]
      assert.ok(
        nonnegative(mean) &&
          nonnegative(maximum) &&
          mean <= 0.001 &&
          mean <= maximum + 1e-12 &&
          maximum <= 0.005,
        channel,
      )
    }
    errors[channel] = {
      maximum: Math.max(...rows.map((d) => d[channel].maximum)),
      worstMean: Math.max(...rows.map((d) => d[channel].mean)),
    }
  }
  const residual = Math.max(...rows.map((d) => d.residual))
  assert.ok(rows.every((d) => nonnegative(d.residual)) && residual <= 0.005)
  let restoredPairs = 0,
    pngMax = 0
  const ownerPixels = {}
  for (const input of inputs) {
    const ownerCounts = []
    for (const [i, visible] of counts.entries()) {
      for (const stage of stages)
        assert.equal(
          rows.filter((d) => d.input === input && d.stage === stage && d.visible === visible).length,
          1,
        )
      let linear
      for (const kind of ['transmission', 'direct', 'samples', 'linear', 'agx']) {
        const [a, b] = stages.map((stage) => image(dir, input + '-' + stage + i + '-' + kind))
        assert.ok(a.equals(b), input + ' ' + kind + ' changed after recovery')
        restoredPairs++
        if (kind === 'linear') linear = a
        if (kind === 'agx') assert.ok(!a.equals(linear), 'Duplicate style')
        if (kind === 'transmission' || kind === 'direct')
          pngMax = Math.max(pngMax, checkOpticalPixels(a, input))
        if (kind === 'samples') {
          let coverage = 0
          const tokens = new Set()
          for (let p = 0; p < a.length; p += 4) {
            const token = a[p] + 256 * a[p + 1] + 65536 * a[p + 2]
            if (!token) continue
            coverage++
            tokens.add(token)
          }
          assert.equal(tokens.size, visible)
          assert.equal(Math.max(...tokens), visible)
          for (const d of rows.filter((d) => d.input === input && d.visible === visible)) {
            if (d.coverage) assert.deepEqual(d.coverage, { pixels: coverage, distinct: tokens.size })
          }
          ownerCounts.push(coverage)
        }
      }
    }
    assert.ok(ownerCounts[0] > ownerCounts[1] && ownerCounts[1] > 0, 'Expected reduced sample coverage')
    ownerPixels[input] = ownerCounts
  }
  return {
    cases: rows.length,
    ...errors,
    residual,
    restoredPairs,
    pngMax,
    ownerPixels,
    ...recovery(dir, report),
  }
}

function measure(api, r) {
  const step = api === 'webgpu' ? 1 : 2
  const perCycle = profile.frames / step
  assert.equal(r.reports.length, profile.frames)
  assert.equal(r.ticks, profile.frames * step)
  assert.ok(r.setupMs.length === step + 1 && r.setupMs.every(nonnegative))
  const reentry = []
  const densityBytes = profile.activeTiles * profile.cellsPerTileSide ** 3 * 4
  for (const [i, f] of r.reports.entries()) {
    const tick = ((i % perCycle) + 1) * step
    assert.equal(f.cycle, 1 + Math.floor(i / perCycle))
    assert.equal(f.tick, tick)
    assert.equal(f.points, counts[Number(tick >= 150)])
    assert.ok(nonnegative(f.elapsed) && Number.isSafeInteger(f.deviceBytes) && f.deviceBytes > 0)
    assert.ok(Number.isSafeInteger(f.bytes) && f.bytes >= 0)
    assert.ok(Number.isSafeInteger(f.hostUploadBytes) && f.hostUploadBytes >= f.bytes)
    assert.ok(Number.isSafeInteger(f.liveResourceBytes) && f.liveResourceBytes >= 0)
    assert.equal(f.readbacks, 0)
    if (tick === 300 + step) {
      // Fresh view must upload both the 24-float point records and all 32^3 extinction cells.
      assert.equal(f.bytes, densityBytes + f.points * 24 * 4)
      reentry.push({ cycle: f.cycle, tick, frames: 1, bytes: f.bytes, elapsedMs: f.elapsed })
    }
  }
  assert.equal(reentry.length, step)
  const times = r.reports.map((f) => f.elapsed).sort((a, b) => a - b)
  const p95 = times[Math.ceil(times.length * 0.95) - 1]
  const maxDeviceBytes = Math.max(...r.reports.map((f) => f.deviceBytes))
  const maxUploadBytes = Math.max(...r.reports.map((f) => f.bytes))
  assert.equal(r.p95, p95)
  assert.equal(r.maxDeviceBytes, maxDeviceBytes)
  assert.equal(r.maxUploadBytes, maxUploadBytes)
  const maxHostUploadBytes = Math.max(...r.reports.map((f) => f.hostUploadBytes))
  const peakAtFrameEnd = Math.max(...r.reports.map((f) => f.liveResourceBytes))
  assert.equal(r.maxHostUploadBytes, maxHostUploadBytes)
  assert.equal(r.readbacks, 0)
  assert.ok(
    Number.isSafeInteger(r.peakResourceBytes) &&
      r.peakResourceBytes >= peakAtFrameEnd &&
      peakAtFrameEnd > 0,
  )
  const limits = {
    p95: profile.frameP95Ms[api],
    maxDeviceBytes: profile.peakMiB[api] * mib,
    maxUploadBytes: step * 4 * mib,
    maxHostUploadBytes: step * 4 * mib,
  }
  const exceeded = Object.entries({ p95, maxDeviceBytes, maxUploadBytes, maxHostUploadBytes })
    .filter(([k, v]) => v > limits[k])
    .map(([k]) => k)
  return {
    frames: times.length,
    cycles: step,
    ticks: r.ticks,
    p95,
    maxDeviceBytes,
    maxUploadBytes,
    maxHostUploadBytes,
    readbacks: r.readbacks,
    peakAtFrameEnd,
    peakResourceBytes: r.peakResourceBytes,
    totalRendererAboveFieldBudget: r.peakResourceBytes > limits.maxDeviceBytes,
    reentry,
    limits,
    exceeded,
  }
}
const result = {}
for (const [i, api] of apis.entries()) {
  const q = read(paths[i], api, 'quality')
  const m = read(paths[i + 2], api, 'measure')
  assert.equal(q.adapter, m.adapter, 'Adapter changed between quality and timing runs')
  result[api] = { adapter: q.adapter, quality: quality(paths[i], q), measure: measure(api, m) }
}
for (const path of [
  'docs/features/virtualized-field/acceptance.cases.json',
  'tests/virtualized-field/browser.entry.mjs',
  'tests/virtualized-field/browser.mjs',
  'tests/virtualized-field/device-probe.mjs',
  'packages/rendering/src/representation/device.ts',
  'packages/rendering/src/representation/device-host.ts',
  'packages/rendering/src/representation/device-shaders.ts',
  'packages/rendering/src/representation/field.ts',
  'packages/rendering/src/offline/medium.ts',
  'packages/engine/src/field/transport.ts',
  'packages/engine/src/cinematic/data.ts',
  'packages/engine/src/observation/index.ts',
  'packages/rendering/src/representation/voxel.ts',
  'packages/engine/src/field/laws-coupling.ts',
]) {
  assert.equal(
    createHash('sha256').update(readFileSync(path)).digest('hex'),
    revision.inputs[path],
    path,
  )
}
console.log(
  JSON.stringify(
    {
      build,
      paths,
      revision,
      sources,
      referenceProfile:
        build.os === 'darwin' &&
        build.arch === 'arm64' &&
        /apple/i.test(result.webgpu.adapter) &&
        /apple m1 max/i.test(result.webgl2.adapter),
      ...result,
      scope:
        'Single replay. Total renderer resources include shared allocations. Full Field residency unverified.',
    },
    null,
    2,
  ),
)
