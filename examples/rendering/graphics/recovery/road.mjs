// Audit the separately qualified GL profile. Reuse the 05 oracles, never the runner.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { compare, gate } from '../verify/audit.mjs'
import { trial, cost, controls, quantiles } from '../verify/clock.mjs'
import { inputHash, lightHistory, matchCost, sha } from '../verify/records.mjs'
import { surface, checkRays } from '../verify/surface.mjs'
import { comparison, readFrame } from '../verify/rgb.mjs'
import { inspectClock, inspectGates } from './qualification.mjs'

const base = 'docs/features/graphics/v1/measurements/'
const root = 'artifacts/graphics-v1-04/'
const path = (key) => base + 'recovery/' + key + '.json.gz'
const packed = (file) => gunzipSync(readFileSync(file))
const json = (file) => JSON.parse(readFileSync(file))
const open = (key) => JSON.parse(packed(path(key)))
const revisions = {
  baseline: '5377662a17672d41605b62f0d627b11c3adcd26a',
  prefix: 'c9627957a2cbf014ea94342b7304660eedf7243a',
  covered: '049ba99e818c50770904c3bb3dcf9c808da75114',
  coveredSky: '049ba99e818c50770904c3bb3dcf9c808da75114',
}
const names = ['native', 'spatial', 'temporal', 'taa']

// Explicit inventory. A missing candidate or control must not silently
// disappear from a recalculation merely because its archive is absent.
export const schedules = {
  720: {
    native: ['prefix'],
    spatial: ['prefix'],
    temporal: ['covered', 'coveredSky'],
    taa: ['covered', 'coveredSky'],
  },
  1080: {
    native: ['prefix'],
    spatial: ['prefix'],
    temporal: ['covered', 'coveredSky'],
    taa: ['covered', 'coveredSky'],
  },
}
export const verifiedPairs = [
  'webgl2-1080-temporal-coveredSky',
  'webgl2-1080-taa-coveredSky',
  'webgl2-720-temporal-coveredSky',
  'webgl2-720-taa-coveredSky',
  'webgl2-1080-native-prefix',
  'webgl2-1080-spatial-prefix',
  'webgl2-720-spatial-prefix',
  'webgl2-720-native-prefix',
]

export function readers(row, prefix) {
  const required = ['atmosphere.aerial', 'lighting.direct', 'volume.march']
  if (prefix) required.push('atmosphere.aerialPrefixes')
  assert.deepEqual(row.shadowReads.map((r) => r.pass).sort(), required.sort())
  for (const r of row.shadowReads) {
    assert(r.valid && r.producer === 'cloud.shadow')
    assert.deepEqual([r.copy, r.next, r.mix, r.revision], row.light)
  }
}

export function timedGl(row, temporal, prefix) {
  const { seq, timing: t, idleMs } = row
  inspectClock(t, idleMs, seq + 1, 'webgl2')
  const labels = t.batches.flatMap((b) => b.labels)
  const count = (key) => labels.filter((l) => l === key).length
  for (const key of [
    'geometry.draw',
    'road.hit',
    'terrain.draw',
    'lighting.occlusion',
    'lighting.direct',
    'volume.march',
    'cloud.trace',
    'toneMapping',
    'present',
  ])
    assert.equal(count(key), 1, key)
  assert.equal(count('atmosphere.aerial'), 32)
  assert.equal(count('atmosphere.aerialPrefixes'), prefix ? 1 : 0)
  if (prefix) assert(labels.indexOf('atmosphere.aerialPrefixes') < labels.indexOf('atmosphere.aerial'))
  assert.equal(count('temporal.accumulate'), Number(temporal))
  assert.equal(count('resolve.bilinear'), Number(!temporal))
  assert.deepEqual(labels.slice(-2), ['toneMapping', 'present'])
  readers(row, prefix)
  return t.gpu
}
export function identity(field) {
  const ids = new Set(),
    scripts = new Map()
  return (s, spec, mode, version, name) => {
    const { height } = spec
    assert(s.id && !ids.has(s.id))
    ids.add(s.id)
    assert.deepEqual(
      [s.api, s.driver, s.batchSize, s.height, s.width, s.data.name, s.data.mode, s.input],
      ['webgl2', 'staged', 8, height, (height * 16) / 9, name, mode, inputHash],
    )
    assert.equal(s.browser, field.browser)
    assert.deepEqual(s.gpu.adapter, field.gpu.adapter)
    assert.equal(s.stats.buffers + s.stats.textures, 0)
    assert.equal(s.build.version, version)
    assert.equal(s.build.revision, revisions[version])
    assert.match(s.build.script, /^[a-f0-9]{64}$/)
    if (!scripts.has(version)) scripts.set(version, s.build.script)
    assert.equal(s.build.script, scripts.get(version))
    if (s.data.kind) {
      const { start, resources } = s.data
      assert.equal(start.instances, 414)
      assert.deepEqual(start.inner, spec.settings.find((s) => s.mode === mode).inner)
      assert.equal(resources.buffers + resources.textures, 0)
      assert.deepEqual(
        [s.data.api, s.data.height, s.data.version, s.data.pass],
        ['webgl2', height, version, true],
      )
    }
  }
}
// Fence checks include time spent by the host. Group whole batches only.
// The checkpoint write shares a batch with other passes on some frames.
export function aerialSignals(rows) {
  const selected = rows.map((r) => {
    let layers = 0,
      all = 0,
      mixed = 0
    for (const batch of r.timing.batches) {
      const slices = batch.labels.filter((l) => l === 'atmosphere.aerial').length
      if (slices > 0 && slices === batch.labels.length) {
        layers += slices
        all += batch.signalMs
      } else if (slices > 0 || batch.labels.includes('atmosphere.aerialPrefixes')) {
        mixed += batch.signalMs
      }
    }
    assert(layers > 0 && layers <= 32)
    return { layers, all, mixed }
  })
  return {
    layers: quantiles(selected.map((v) => v.layers)),
    isolatedMs: quantiles(selected.map((v) => v.all)),
    sharedMs: quantiles(selected.map((v) => v.mixed)),
  }
}
function visit(item, ctx) {
  const { spec, mode, version, verify, mask, local, reference } = ctx
  const { height } = spec
  const { capture, labels, runs, qualified } = item
  const prefix = version === 'prefix' || version === 'coveredSky'
  const temporal = spec.settings.find((s) => s.mode === mode).temporal
  const dir = root + 'staged/' + [version, 'webgl2', height, mode].join('/') + '/'
  assert.deepEqual(
    [item.api, item.height, item.mode, item.version, item.input, qualified],
    ['webgl2', height, mode, version, inputHash, true],
  )
  assert.deepEqual(labels, [])
  verify(capture, spec, mode, version, 'capture')
  assert.equal(capture.data.kind, 'capture')
  if (local) assert.deepEqual(json(dir + 'capture.json'), capture)
  const { pixels } = capture.data
  const quality = surface(capture.data, reference ?? pixels, mask)
  const signature = pixels.map((r) => [r.seq, r.cycles, r.light, r.cascades])
  for (const row of pixels) readers(row, prefix)
  const trials = runs.map((s, i) => {
    verify(s, spec, mode, version, 'cost' + (i + 1))
    assert.equal(s.data.kind, 'cost')
    assert.equal(s.data.start.hash, capture.data.start.hash)
    if (local) matchCost(json(dir + s.data.name + '.json'), s, labels)
    const { timeline, rates } = lightHistory(s.data, capture.data.light)
    assert.deepEqual(timeline, signature)
    assert.deepEqual(rates, capture.data.rates)
    return trial(s.data, labels, temporal, (r) => timedGl(r, temporal, prefix))
  })
  const stats = cost(trials, item.summary, qualified)
  const rows = runs.flatMap((s) => s.data.measures.slice(60))
  const ratio = quantiles(rows.filter((r) => r.timing.gpu !== null).map((r) => r.timing.gpu / r.idleMs))
  return { id: capture.id, ...quality, stats, ratio, signals: aerialSignals(rows), dir, capture }
}

export function orderEvidence(orders, ctx, baseline, candidate) {
  const { spec, mode, version, verify, local } = ctx
  assert.deepEqual(
    [orders.api, orders.height, orders.mode, orders.version, orders.input, orders.qualified],
    ['webgl2', spec.height, mode, version, inputHash, true],
  )
  if (local) assert.deepEqual(JSON.parse(packed(candidate.dir + 'controls.json.gz')), orders)
  for (const s of orders.visits) {
    const b = s.data.name.endsWith('-B')
    const source = b ? candidate : baseline
    verify(s, spec, mode, b ? version : 'baseline', s.data.name)
    assert.equal(s.data.capture, source.id)
    assert.equal(s.data.hash, source.capture.data.start.hash)
    if (local) {
      const stored = json(candidate.dir + s.data.name + '.json')
      if (!s.environment) delete stored.environment
      assert.deepEqual(stored, s)
    }
    for (const r of s.data.rows) {
      const { timing, ...data } = r.evidence
      const { cycles, light, cascades, shadowReads } = source.capture.data.pixels[r.seq - 60]
      assert.deepEqual(data, { cycles, light, cascades, shadowReads })
      assert.deepEqual(timing.submissions, r.submissions)
      assert.equal(timing.missing, r.missing)
      assert.equal(timing.gpu !== null, r.valid)
      timedGl(
        { ...r, ...r.evidence },
        ['temporal', 'taa'].includes(mode),
        b && (version === 'prefix' || version === 'coveredSky'),
      )
    }
  }
  return controls(orders, true)
}
function checkDiff(diff, a, b) {
  const before = a.capture.data,
    after = b.capture.data
  const label = (d) => [d.api, d.mode, d.version]
  assert.deepEqual([diff.api, diff.mode, diff.version], label(after))
  assert.deepEqual([diff.refApi, diff.refMode, diff.refVersion], label(before))
  assert.equal(diff.height, after.height)
  assert.equal(before.light, after.light)
  const same = after.pixels.filter((r, i) => r.digest === before.pixels[i].digest).length
  assert.equal(diff.same, same)
  if (same === 240) {
    assert.equal(diff.first, null)
    for (const [key, s] of Object.entries(diff.result))
      if (key !== 'pass') {
        assert(s.n > 0 && s.max === 0 && s.mean === 0 && s.p99 === 0 && s.worst === null)
      }
  }
  return compare(diff, a, b)
}
async function replay(checks, frames, height) {
  const size = (height * height * 16) / 3
  const list = [...new Set(checks.flatMap((c) => [c.a, c.b]))]
  for (const c of checks) c.stats = comparison((height * 16) / 9, height)
  for (const [i, mask] of frames.entries()) {
    const buffers = new Map()
    for (const record of list)
      buffers.set(
        record,
        await readFrame(
          record.dir + 'capture.json.frames/' + mask.seq + '.gz',
          size,
          record.capture.data.pixels[i].digest,
        ),
      )
    for (const { a, b, stats } of checks) stats.sample(mask, buffers.get(a), buffers.get(b))
  }
  for (const { stats, diff } of checks) {
    const { same, first, result } = stats.finish()
    assert.deepEqual([same, first, result], [diff.same, diff.first, diff.result])
  }
}

export async function auditRoad({
  heights = [720, 1080],
  versions = ['baseline'],
  local = false,
  paired = [],
} = {}) {
  const manifest = readFileSync(base + 'input.json')
  assert.equal(new Set(paired).size, paired.length, 'repeated control')
  for (const key of paired) {
    const [api, h, m, v] = key.split('-')
    assert(api === 'webgl2' && schedules[h][m].includes(v), 'unregistered control ' + key)
  }
  assert.equal(sha(manifest), inputHash)
  const input = JSON.parse(manifest)
  const qualification = open('qualification')
  inspectGates(qualification)
  const verify = identity(qualification.webgl2.field)
  const out = {}
  for (const height of heights) {
    const spec = input.files.find((s) => s.height === height)
    const bytes = packed(base + 'masks/' + height + '.json.gz')
    assert.equal(sha(bytes), spec.hash)
    const mask = JSON.parse(bytes)
    checkRays(input, spec, mask)
    const checks = []
    let native, otherNative
    for (const mode of names) {
      let baseline, first
      const required = versions === 'registered' ? ['baseline', ...schedules[height][mode]] : versions
      assert(required[0] === 'baseline' && required.length <= 3)
      for (const version of required) {
        const key = ['webgl2', height, mode, version].join('-')
        const item = open(key)
        const ctx = { spec, mode, version, verify, local, mask, reference: native?.capture.data.pixels }
        const row = visit(item, ctx)
        native ??= row
        baseline ??= row
        const check = (a, diff) => {
          checks.push({ a, b: row, diff })
          return checkDiff(diff, a, row)
        }
        let adoption = null
        if (version === 'baseline') {
          if (mode === 'native') assert.equal(item.comparison, null)
          else check(native, item.comparison)
          const other = JSON.parse(packed(base + key.replace('webgl2', 'webgpu') + '.json.gz')).capture
          otherNative ??= other.data.pixels
          check(
            {
              id: other.id,
              capture: other,
              ...surface(other.data, otherNative, mask),
              dir: root + 'baseline/webgpu/' + height + '/' + mode + '/',
            },
            item.cross,
          )
          if (height === 720) {
            const old = JSON.parse(packed(base + key + '.json.gz')).capture
            assert.equal(old.driver, 'commands')
            assert.deepEqual(
              old.data.pixels.map((p) => p.digest),
              row.capture.data.pixels.map((p) => p.digest),
            )
          }
        } else {
          const image = check(baseline, item.comparison)
          let prior = null
          if (version === 'coveredSky') {
            assert.equal(first.capture.data.version, 'covered')
            prior = check(first, item.prior)
          } else assert.equal(item.prior, undefined)
          first ??= row
          if (paired.includes(key)) {
            assert(
              image && prior !== false && row.stats.gpu95 <= 0.9 * baseline.stats.gpu95,
              'control before image and five-trial gate',
            )
          }
          const evidence = paired.includes(key)
            ? orderEvidence(open(key + '.controls'), ctx, baseline, row)
            : null
          adoption = {
            ...gate(baseline.stats.gpu95, row.stats.gpu95, image && prior !== false, evidence),
            ...(prior !== null && {
              prior,
              priorFrames: item.prior.same,
              priorError: item.prior.result.absolute.max,
            }),
            orders: evidence,
          }
        }
        const { capture, dir, ...summary } = row
        out[key] = {
          ...summary,
          same: item.comparison?.same,
          cross99: item.cross?.result.absolute.p99,
          adoption,
        }
      }
    }
    if (local) await replay(checks, mask.frames, height)
  }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(
    JSON.stringify(
      await auditRoad({
        local: process.argv.includes('--local'),
        ...(process.argv.includes('--720') && { heights: [720] }),
        versions: process.argv.includes('--baseline') ? ['baseline'] : 'registered',
        paired: verifiedPairs,
      }),
      null,
      2,
    ),
  )
}
