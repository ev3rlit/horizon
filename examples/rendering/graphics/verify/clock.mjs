// Reconstruct elapsed time on the integer nanosecond axis. Extending the
// rightmost endpoint counts nested and partially overlapping passes only once.
import assert from 'node:assert/strict'

export function elapsed(spans) {
  assert(spans.length > 0, 'missing device intervals')
  let end = 0,
    ns = 0
  for (const [a, b] of [...spans].sort(([a], [b]) => a - b)) {
    assert(Number.isSafeInteger(a) && Number.isSafeInteger(b) && 0 <= a && a <= b, 'bad interval')
    ns += Math.max(0, b - Math.max(a, end))
    end = Math.max(end, b)
  }
  assert(ns > 0, 'empty submission')
  return ns / 1e6
}

export function near(observed, expected, label) {
  assert(
    Number.isFinite(observed) && Number.isFinite(expected) && Math.abs(observed - expected) < 1e-8,
    label + ' expected ' + expected + ', found ' + observed,
  )
}

export function quantiles(values) {
  assert(values.length && values.every(Number.isFinite), 'missing or invalid samples')
  const sorted = Float64Array.from(values).sort()
  const rank = (p) => sorted[Math.ceil((sorted.length * p) / 100) - 1]
  return {
    n: sorted.length,
    min: sorted[0],
    p50: rank(50),
    p95: rank(95),
    p99: rank(99),
    max: sorted.at(-1),
  }
}

export function checkStats(record, values) {
  const actual = quantiles(values)
  for (const k in actual) near(record[k], actual[k], k)
  return actual
}

export function submit(row, labels, temporal) {
  const { seq, idleMs, timing: t } = row
  assert.deepEqual(t.submissions, [seq + 1], 'submission identity')
  assert(idleMs > 0 && Number.isFinite(idleMs))
  if (!labels.length) {
    assert.deepEqual(t.passes, [])
    assert(Number.isFinite(t.rawQueryMs) && t.rawQueryMs > idleMs + 0.35, 'expected out-of-range query')
    assert.equal(t.gpu, null)
    assert.equal(t.missing, 'range')
    return null
  }
  const spans = [],
    names = []
  for (const [i, ...range] of t.passes) {
    assert(Number.isInteger(i) && labels[i] && [0, 2].includes(range.length), 'invalid pass')
    names.push(labels[i])
    if (range.length) {
      assert(range[1] > range[0], 'empty interval for ' + labels[i])
      spans.push(range)
    } else {
      assert(
        ['geometry.emission', 'shadow.cascade0.still.masked', 'shadow.cascade1.still.masked'].includes(
          labels[i],
        ),
        'empty pass ' + labels[i],
      )
    }
  }
  const resolve = temporal ? 'temporal.accumulate' : 'resolve.bilinear'
  for (const required of [
    'geometry.draw',
    'road.hit',
    'terrain.draw',
    'lighting.occlusion',
    'lighting.direct',
    'volume.march',
    'atmosphere.aerial',
    resolve,
    'toneMapping',
    'present',
  ]) {
    assert.equal(names.filter((n) => n === required).length, 1, required + ' at ' + seq)
  }
  const forbidden = temporal ? 'resolve.bilinear' : 'temporal.accumulate'
  assert(!names.includes(forbidden), 'duplicate resolve')
  assert.deepEqual(names.slice(-2), ['toneMapping', 'present'])
  const ms = elapsed(spans)
  near(t.gpu, ms, 'union at ' + seq)
  assert(ms <= idleMs + 0.35 && t.missing === null)
  return ms
}

export function trial({ measures, summary, pass }, labels, temporal, observe = submit) {
  assert.equal(measures.length, 300)
  const samples = measures
    .map((row, i) => {
      assert.equal(row.seq, i)
      return observe(row, labels, temporal)
    })
    .slice(60)
  const halves = [samples.slice(0, 120), samples.slice(120)].map((a) => a.filter(Boolean).length)
  const valid = samples.filter(Boolean)
  assert.deepEqual(summary.halves, halves)
  assert.deepEqual(summary.missing, valid.length === 240 ? {} : { range: 240 - valid.length })
  assert.equal(
    pass,
    halves.every((n) => n >= 114),
  )
  assert.equal(summary.pass, pass)
  if (!valid.length) assert.equal(summary.gpu, null)
  const gpu = valid.length ? checkStats(summary.gpu, valid) : null
  assert.equal(summary.worst, gpu ? 60 + samples.indexOf(gpu.max) : -1)
  const peak = Math.max(...measures.map((r) => r.bytes))
  assert.equal(summary.peakBytes, peak)
  const stats = { peak, gpu95: gpu?.p95, gpu50: gpu?.p50 }
  for (const key of ['prepare', 'submit', 'idle', 'request', 'interval', 'upload']) {
    const values = measures
      .slice(60)
      .map((row) =>
        key === 'upload' ? row.timing.upload : key === 'interval' ? row.interval : row[key + 'Ms'],
      )
    const { p50, p95 } = checkStats(summary[key], values)
    if (key !== 'interval') stats[key + '95'] = p95
    if (key === 'request' || key === 'idle') stats[key + '50'] = p50
  }
  return { halves, stats }
}

export function cost(trials, summary, qualified) {
  if (!trials.length) {
    assert(!qualified && summary === null)
    return null
  }
  assert.equal(trials.length, 5)
  const halves = trials.map((t) => t.halves)
  assert.deepEqual(summary.halves, halves)
  const valid = halves.flat().reduce((a, b) => a + b)
  const pass = qualified && halves.flat().every((n) => n >= 114)
  assert.equal(summary.qualified, qualified)
  assert.equal(summary.pass, pass)
  assert.equal(summary.valid, valid)
  assert.deepEqual(summary.missing, valid === 1200 ? {} : { range: 1200 - valid })
  const result = { valid }
  for (const key in trials[0].stats) {
    const values = trials.map((t) => t.stats[key])
    if (values.every((v) => v === undefined)) {
      assert.equal(summary[key], null)
      continue
    }
    const { min, max, p50 } = quantiles(values)
    const archived = summary[key]
    assert.equal(archived.values.length, 5)
    values.forEach((v, i) => near(archived.values[i], v, key))
    near(archived.min, min, key)
    near(archived.median, p50, key)
    near(archived.max, max, key)
    result[key] = key === 'peak' ? max : p50
  }
  if (!pass) result.gpu95 = null
  return result
}

export function controls(orders, qualified) {
  assert.equal(orders.visits.length, 4)
  const legs = orders.visits.map(({ data: { rows, name, summary }, started }, i) => {
    assert.equal(name, ['AB-A', 'AB-B', 'BA-B', 'BA-A'][i])
    if (i) assert(Date.parse(started) > Date.parse(orders.visits[i - 1].started))
    assert.equal(rows.length, 120)
    rows.forEach((r, index) => {
      assert.equal(r.seq, 120 + index)
      assert.deepEqual(r.submissions, [r.seq + 1])
      assert(r.requestMs >= r.idleMs && r.idleMs > 0)
      assert.equal(r.valid, qualified)
      assert.equal(r.missing, qualified ? null : 'range')
    })
    const valid = rows.filter((r) => r.valid).length
    assert.equal(summary.valid, valid)
    checkStats(
      summary.request,
      rows.map((r) => r.requestMs),
    )
    return {
      valid,
      ...checkStats(
        summary.idle,
        rows.map((r) => r.idleMs),
      ),
    }
  })
  const ratios = [
    [0, 1],
    [3, 2],
  ].map(([a, b], i) => {
    const idle50 = legs[b].p50 / legs[a].p50,
      idle95 = legs[b].p95 / legs[a].p95
    const pass =
      qualified && Math.min(legs[a].valid, legs[b].valid) >= 114 && idle50 <= 0.95 && idle95 <= 1.1
    const ratio = { idle50, idle95, pass }
    assert.deepEqual(i ? orders.last : orders.first, ratio)
    return ratio
  })
  assert.equal(
    orders.pass,
    ratios.every((r) => r.pass),
  )
  return ratios
}
