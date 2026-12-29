// Keep signed changes by physical scale separate from the scalar grade.
// Each level compares children against their 2x2 parent in research-metrics.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hash, lines, read } from './reference.mjs'

const url = (name) => new URL(name, import.meta.url)
const file = (name) => readFileSync(url(name))
const fixed = (x) => (Number.isFinite(x) ? Number(x.toPrecision(7)) : null)
const sum = (a) => a.reduce((s, v) => s + v, 0)
const med = (a) => {
  a = a.filter(Number.isFinite).toSorted((x, y) => x - y)
  return fixed(a[Math.ceil(a.length / 2) - 1])
}
const fields = ['luma', 'normal']
const versions = ['source', 'before', 'after']
const count = (a, f) => a.filter(f).length
const group = (rows, f) =>
  Object.fromEntries(
    [...Map.groupBy(rows, f)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, set]) => [key, summary(set)]),
  )

export function compareBands(a, b) {
  assert.ok(a.length === b.length && a.length >= 2)
  for (const x of [...a, ...b]) assert.ok(Number.isFinite(x) && x >= 0)
  const sa = sum(a),
    sb = sum(b)
  // Constant fields are a separate mass, never an all-zero probability distribution.
  const weights = (v, s) => (s ? v.map((x) => x / s) : null)
  const p = weights(a, sa),
    q = weights(b, sb)
  if (!p || !q) return { tv: sa === sb ? 0 : 1, flat: !p && !q ? 'both' : !p ? 'source' : 'generated' }
  const diff = q.map((v, i) => v - p[i])
  const fine = (v) => v[0] + v[1]
  const extreme = (v) => (Math.abs(v) < 1e-12 ? null : 2 ** (1 + diff.indexOf(v)))
  return {
    tv: sum(diff.map(Math.abs)) / 2,
    flat: null,
    fineSource: fine(p),
    fineGenerated: fine(q),
    fineDelta: fine(q) - fine(p),
    missing: extreme(Math.min(...diff)),
    excess: extreme(Math.max(...diff)),
    sourceRms: Math.sqrt(sa),
    generatedRms: Math.sqrt(sb),
  }
}
function channelSummary(rows, key) {
  const available = rows.map((r) => r[key]).filter((x) => x?.after)
  const usable = available.filter((x) => !x.after.flat)
  const peaks = (name) =>
    Object.fromEntries(
      [...Map.groupBy(usable, (x) => x.after[name] ?? 'same')]
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([k, v]) => [k, v.length]),
    )
  return {
    n: available.length,
    nonFlat: usable.length,
    source: med(usable.map((x) => x.after.fineSource)),
    before: med(usable.map((x) => x.before.fineGenerated)),
    after: med(usable.map((x) => x.after.fineGenerated)),
    delta: med(usable.map((x) => x.after.fineDelta)),
    undershoot10pp: count(usable, (x) => x.after.fineDelta < -0.1),
    overshoot10pp: count(usable, (x) => x.after.fineDelta > 0.1),
    closer: count(available, (x) => x.after.tv < x.before.tv),
    farther: count(available, (x) => x.after.tv > x.before.tv),
    missing: peaks('missing'),
    excess: peaks('excess'),
  }
}
function summary(rows) {
  // Rows are luma, columns are projected normal length. +/-10 points is a
  // descriptive interval. Missing or uniform data never increments its centre.
  const direction = (value) => (!Number.isFinite(value) ? null : value < -0.1 ? 0 : value > 0.1 ? 2 : 1)
  const fine = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]
  let unavailable = 0
  for (const row of rows) {
    const l = direction(row.luma?.after.fineDelta)
    const n = direction(row.normal?.after.fineDelta)
    if (l === null || n === null) unavailable++
    else fine[l][n]++
  }
  return {
    n: rows.length,
    fineLumaByNormal: fine,
    unavailable,
    ...Object.fromEntries(fields.map((k) => [k, channelSummary(rows, k)])),
  }
}
export function inspectBands(r, base) {
  assert.equal(r.transfer, 'checked')
  assert.match(r.observer, /^[0-9a-f]{64}$/)
  for (const k of [
    'id',
    'family',
    'revision',
    'browser',
    'script',
    'sourceHash',
    'basisHash',
    'width',
    'height',
    'extentM',
  ])
    assert.deepEqual(r[k], base[k], r.id + ' ' + k)
  let n = 0
  for (let x = Math.min(r.width, r.height); x > 8 && n < 8; x = Math.floor(x / 2)) n++
  const result = {}
  assert.equal(r.samples.length, 2)
  for (const [i, s] of r.samples.entries()) {
    const prior = base.samples[i]
    assert.deepEqual([s.backend, s.side], ['webgpu', versions[i + 1]])
    for (const k of ['backend', 'side', 'raw', 'key', 'digest'])
      assert.equal(s[k], prior[k], r.id + ' ' + k)
    for (const key of fields) {
      const expected = prior.diagnostics[key + 'EnergyTV']
      const v = r.source[key]
      if (expected == null) {
        assert.ok(key === 'normal' && base.source.negativeZ > 0 && v === null && s[key] === null)
        continue
      }
      assert.equal(v.length, n)
      const values = compareBands(v, s[key])
      assert.ok(Math.abs(values.tv - expected) < 1e-7, r.id + ' ' + key)
      result[key] ??= {}
      result[key][s.side] = values
    }
  }
  return result
}
function report(root) {
  assert.ok(root)
  const complete = root === 'offline',
    partial = process.argv.includes('--partial')
  const original = lines('grid-observations.jsonl')
  const input = complete
    ? lines('bands-observations.jsonl')
    : original.flatMap(({ id }) => {
        const f = join(root, 'inspection', 'bands', id + '.json')
        if (partial && !existsSync(f)) return []
        const r = read(f)
        return partial && !r.transfer ? [] : [r]
      })
  const [header, ...records] = file('impact.tsv').toString().trim().split('\n')
  const impact = new Map(
    records.map((s) => {
      const r = Object.fromEntries(header.split('\t').map((k, i) => [k, s.split('\t')[i]]))
      return [r.id, r]
    }),
  )
  const baseline = new Map(original.map((r) => [r.id, r]))
  assert.equal(new Set(input.map((x) => x.id)).size, input.length)
  const rows = input.map((r) => {
    const peer = baseline.get(r.id)
    const { family, route, primary, cause } = impact.get(r.id)
    assert.equal(r.family, family)
    const [u, v] = r.extentM
    return {
      id: r.id,
      family,
      route,
      primary,
      cause,
      mm4x: fixed((4000 * u) / r.width),
      mm4y: fixed((4000 * v) / r.height),
      ...inspectBands(r, peer),
    }
  })
  const valid = rows.filter((r) => r.cause !== 'incomplete')
  const misses = valid.filter((r) => r.cause !== 'within')
  const report = {
    scope:
      'WebGPU, seed 7. Same 1K raw before and after buffers as the published grades. Relative energy at 2 and 4 texel support, compared with all observed levels. +/-10 percentage points is descriptive, not an acceptance criterion. RMS only covers measured levels.',
    revision: original[0].revision,
    observer: input[0]?.observer,
    inputs: Object.fromEntries(
      ['impact.tsv', 'grid-observations.jsonl'].map((name) => [name, hash(file(name))]),
    ),
    all: summary(rows),
    complete: summary(valid),
    failed: summary(misses),
    byCause: group(valid, (r) => r.cause),
    byPattern: group(misses, (r) => r.primary),
    byFamily: group(misses, (r) => r.family),
  }
  console.log({ n: input.length, failed: report.failed })
  if (partial) return
  assert.equal(input.length, 878)
  assert.equal(new Set(input.map((x) => x.observer)).size, 1)
  assert.equal(valid.length, read(url('impact.json')).all.complete)
  assert.equal(misses.length, read(url('impact.json')).all.failedFrequency)
  const expand = (r) =>
    Object.fromEntries(
      fields.flatMap((k) => {
        const x = r[k]?.after
        return Object.entries({
          Source: x?.fineSource,
          Before: r[k]?.before?.fineGenerated,
          After: x?.fineGenerated,
          Delta: x?.fineDelta,
          MissingPx: x?.missing,
          ExcessPx: x?.excess,
          SourceRms: x?.sourceRms,
          AfterRms: x?.generatedRms,
        }).map(([col, v]) => [k + col, fixed(v)])
      }),
    )
  const table = rows.map(({ luma, normal, ...r }, i) => ({ ...r, ...expand(rows[i]) }))
  const tsv = [Object.keys(table[0]), ...table.map((r) => Object.values(r))]
    .map((row) => row.map((v) => v ?? '-').join('\t') + '\n')
    .join('')
  const body = input.map((r) => JSON.stringify(r) + '\n').join('')
  for (const [name, bytes] of Object.entries({
    'bands-observations.jsonl': body,
    'bands.tsv': tsv,
    'bands-report.json': JSON.stringify({ ...report, observationHash: hash(body) }, null, 2) + '\n',
  })) {
    if (complete) assert.equal(hash(bytes), hash(file(name)), name)
    else writeFileSync(url(name), bytes)
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) report(process.argv[2])
