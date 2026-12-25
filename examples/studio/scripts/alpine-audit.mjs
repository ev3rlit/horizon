// Recompute the published statistics independently. This script deliberately
// imports no renderer, measurement, frame or camera code.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const rounded = (n) => Number(n.toFixed(4))

function checkDistribution(xs, published, label) {
  if (!xs.length) return assert.equal(published, null, label)
  assert.ok(
    xs.every((x) => Number.isFinite(x) && x >= 0),
    label,
  )
  const sorted = xs.toSorted((a, b) => a - b)
  assert.equal(sorted.length, published.n, label)
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length
  assert.ok(Math.abs(mean - published.mean) < 0.00005001, label)
  for (const [key, q] of Object.entries({ p50: 0.5, p95: 0.95, p99: 0.99, max: 1 })) {
    assert.equal(rounded(sorted[Math.ceil(q * xs.length) - 1]), published[key], label + ' ' + key)
  }
}

// A GPU can overlap render passes. Sweep the interval endpoints, counting
// each period only once within the corresponding pass.
function passes(query) {
  const totals = {}
  for (const stamp of query) {
    if (!stamp.labels) continue
    assert.equal(stamp.labels.length, stamp.spans.length)
    for (const label of new Set(stamp.labels)) {
      const events = []
      for (const [i, [start, stop]] of stamp.spans.entries())
        if (label === stamp.labels[i]) {
          assert.ok(start >= 0 && stop >= start && stop <= stamp.elapsed + 1e-5, label)
          events.push([start, 1], [stop, -1])
        }
      let count = 0,
        prev = 0,
        t = 0
      for (const [time, change] of events.sort(([a], [b]) => a - b)) {
        if (count) t += time - prev
        count += change
        prev = time
      }
      ;(totals[label] ??= []).push(t)
    }
  }
  return totals
}

export function auditTiming(samples, report) {
  const { settings } = report
  assert.deepEqual(samples.recordColumns, ['intervalMs', 'cpuMs', 'triangles', 'calls'])
  assert.equal(samples.route.length, settings.route)
  assert.equal(samples.frames.length, settings.frames)
  assert.equal(samples.queries.length, settings.queries)
  let measures = 0,
    frames = 0,
    queries = 0,
    validQueries = 0
  function group(label, set, metric) {
    assert.ok(set.length, label)
    const rows = set.flatMap((r) => r.sample.records)
    const stamps = set.flatMap((r) => r.query ?? [])
    for (const [i, k] of ['interval', 'cpu', 'triangles', 'calls'].entries())
      checkDistribution(
        rows.map((r) => r[i]),
        metric[k],
        label + ' ' + k,
      )
    const accepted = stamps.filter((q) => Number.isFinite(q.elapsed))
    validQueries += accepted.length
    checkDistribution(
      accepted.map((q) => q.elapsed),
      metric.gpu,
      label + ' gpu',
    )
    const perLabel = passes(stamps)
    assert.deepEqual(Object.keys(perLabel).sort(), Object.keys(metric.passes ?? {}).sort(), label)
    for (const [key, values] of Object.entries(perLabel))
      checkDistribution(values, metric.passes[key], label + ' ' + key)
    if (metric.fps !== undefined) {
      const total = rows.reduce((s, r) => s + r[0], 0)
      assert.equal(rounded((1000 * rows.length) / total), metric.fps, label)
      assert.ok(set[0].sample.clock >= settings.seconds - 0.00001, label)
    }
    frames += rows.length
    measures++
    queries += stamps.length
  }
  assert.deepEqual(Object.keys(samples.worlds), Object.keys(report.worlds))
  for (const [id, v] of Object.entries(report.worlds)) {
    const s = samples.worlds[id]
    assert.equal(s.rail.sample.records.length, samples.route.length)
    group(id + ' / route', [s.rail], v.rail)
    group(id + ' / playback', [s.play], v.playback)
    group(id + ' / held', [s.held], v.held)
    assert.deepEqual(s.recall.keys, v.recall.map((x) => x.name).concat(v.recall.map((x) => x.name)))
    for (const [i, { first, again }] of v.recall.entries()) {
      assert.equal(first, s.recall.sample.records[i][0])
      assert.equal(again, s.recall.sample.records[i + v.recall.length][0])
    }
    for (const [key, value] of Object.entries(s.stress)) group(id + ' / ' + key, [value], v.stress[key])
    for (const [kind, set] of [
      ['layers', s.runs],
      ['macro', s.macro],
      ['cache', s.cache.runs],
    ]) {
      if (!set) {
        assert.ok(!v[kind])
        continue
      }
      const modes = new Set(set.map((r) => r.mode))
      assert.deepEqual([...modes].sort(), Object.keys(v[kind]).sort())
      for (const mode of modes) {
        const runs = set.filter((x) => x.mode === mode)
        assert.equal(runs.length, kind === 'cache' ? 2 : settings.sweeps)
        for (const run of runs)
          assert.equal(
            run.sample.records.length,
            kind === 'cache' ? s.cache.keys.length * s.cache.laps : settings.frames,
          )
        group(id + ' / ' + kind + ' / ' + mode, runs, v[kind][mode])
      }
    }
  }
  return { measures, frames, queries, validQueries }
}

// Decode the original, lossless frames again. Preview compression never
// enters the brightness, percentile or repeatability checks.
function pixels(a, b, p, label) {
  const n = a.width * a.height
  const hist = new Uint32Array(256)
  let sum = 0,
    sq = 0
  for (let i = 0; i < a.data.length; i += 4) {
    assert.ok(a.data[i + 3] === 255 && b.data[i + 3] === 255, label)
    const l = a.data[i] * 0.2126 + a.data[i + 1] * 0.7152 + a.data[i + 2] * 0.0722
    sum += l
    sq += l * l
    for (let c = 0; c < 3; c++) hist[Math.abs(a.data[i + c] - b.data[i + c])]++
  }
  let total = 0,
    high = 0,
    rank = 0,
    max = 0
  for (const [diff, count] of hist.entries()) {
    if (count) max = diff
    if (high < 0.99 * 3 * n) rank = diff
    high += count
    total += diff * count
  }
  assert.deepEqual(
    { width: a.width, height: a.height, max, p99: rank, mean: total / (3 * n) },
    {
      width: p.width,
      height: p.height,
      max: p.max,
      p99: p.p99,
      mean: p.mean,
    },
    label,
  )
  assert.ok(Math.abs(p.sigma - Math.sqrt(sq / n - (sum / n) ** 2)) < 1e-6, label)
}

export async function auditReport(root) {
  const load = (name) => readFile(join(root, name))
  const report = JSON.parse(await load('results.json'))
  const evidence = JSON.parse(await load('evidence.json'))
  const gz = await load('samples.json.gz')
  assert.equal(hash(gz), report.samplesSha256, 'timing digest')
  const metrics = auditTiming(JSON.parse(gunzipSync(gz)), report)
  for (const k of ['width', 'height', 'gl']) assert.equal(evidence.settings[k], report.settings[k], k)
  for (const k of ['api', 'name', 'samples']) assert.equal(evidence.device[k], report.device[k], k)
  for (const k of ['browser', 'cpu', 'os']) assert.equal(evidence.system[k], report.system[k], k)
  for (const record of [report, evidence]) {
    for (const [file, digest] of Object.entries(record.sources)) {
      assert.match(file, /^(?:package-lock\.json|(?:src|assets|worlds|tests)\/[\w.\/-]+)$/)
      assert.ok(!file.split('/').includes('..'))
      assert.equal(hash(await readFile(file)), digest, 'source changed ' + file)
    }
  }
  let pictures = 0,
    pairs = 0
  for (const [id, world] of Object.entries(evidence.worlds)) {
    assert.match(id, /^[a-z0-9-]+$/)
    const file =
      (id === 'rainline' ? 'docs/references/worlds/' : 'examples/studio/worlds/') + id + '.json'
    assert.equal(file, world.document)
    assert.equal(hash(await readFile(file)), world.sha256, file)
    if (report.worlds[id]) assert.equal(report.worlds[id].sha256, world.sha256, file)
    const read = (key) => load(id + '-' + key + '.png')
    for (const [key, shot] of Object.entries(world.shots)) {
      assert.match(key, /^[a-zA-Z0-9.\-]+$/)
      const bytes = await read(key)
      assert.equal(hash(bytes), shot.sha256, id + ' ' + key)
      assert.equal(bytes.readUInt32BE(16), report.settings.width)
      assert.equal(bytes.readUInt32BE(20), report.settings.height)
      assert.ok(shot.clearance > 0.2)
      pictures++
    }
    // Reuse a decoded control for all its variants. Limit memory to two
    // decoded frames instead of retaining the entire survey.
    const byControl = Object.entries(world.pairs).sort(([a], [b]) => a.localeCompare(b))
    let previous, control
    for (const [key, stats] of byControl) {
      const [left, right] = key.split('__')
      const a = world.shots[left],
        b = world.shots[right]
      assert.deepEqual(a.pose, b.pose, key)
      assert.equal(a.seconds, b.seconds, key)
      if (previous !== left) control = PNG.sync.read(await read(left))
      previous = left
      pixels(control, PNG.sync.read(await read(right)), stats, id + ' / ' + key)
      pairs++
    }
  }
  return { report, evidence, checks: { ...metrics, pictures, pairs } }
}
