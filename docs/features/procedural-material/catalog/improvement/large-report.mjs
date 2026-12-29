import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hash, lines, read } from './reference.mjs'
import { targets, extras } from '../design.mjs'

const url = (name) => new URL(name, import.meta.url)
const size = 2048,
  n = size * size,
  bytes = 4 * n
export const batchSize = 27
const planes = ['color', 'normal', 'orm', 'height']
const devices = ['webgpu', 'webgl2']
const digest = (x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
const pair = (a, check) => Array.isArray(a) && a.length === 2 && a.every(check)
const count = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max
const span = (v) => Number.isFinite(v) && v > 0
const f = (x) => +x.toFixed(7)
const pct = (items, p) => f(items.toSorted((a, b) => a - b)[Math.ceil(items.length * p) - 1])
const stats = (items) => ({
  n: items.length,
  min: f(Math.min(...items)),
  median: pct(items, 0.5),
  p95: pct(items, 0.95),
  max: pct(items, 1),
})
export function roster({
  graphs = lines('frozen-graphs.jsonl'),
  revision = read(url('bytes.json')).catalogRevision,
  replay = lines('../replay.jsonl'),
} = {}) {
  const families = new Map([...targets.map((t) => [t[0], t[2]]), ...extras.map((t) => [t[1], t[0]])])
  const frozen = new Map(graphs.filter((x) => x.stage === 'final').map((x) => [x.name, x]))
  const subjects = replay.map(({ id, variant, digest }) => {
    const name = id + (variant ? '~' + variant : '')
    const record = frozen.get(name)
    assert.ok(families.has(id) && record && digest && record.digest, name)
    return {
      id,
      ...(variant ? { variant } : {}),
      name,
      family: families.get(id),
      key: record.key,
      bundle: digest,
      revision,
    }
  })
  assert.equal(new Set(subjects.map((s) => s.name)).size, 972)
  assert.equal(new Set(subjects.map((s) => s.id)).size, 903)
  assert.equal(subjects.length, 972)
  return subjects
}
export function validatePair(record, item) {
  assert.deepEqual(item.input, record)
  assert.equal(item.key, record.key)
  assert.ok(span(item.span))
  assert.ok(pair(item.ms, span))
  assert.ok(pair(item.rangeM, (r) => pair(r, Number.isFinite) && r[0] <= r[1]))
  assert.ok(pair(item.coverage, (k) => count(k, n)))
  assert.ok(Math.abs(item.coverage[1] - item.coverage[0]) <= item.channels.color.abs)
  assert.deepEqual(Object.keys(item.channels), planes)
  for (const name of planes) {
    const { abs, max, severe, sha } = item.channels[name]
    assert.ok(pair(sha, digest))
    assert.ok(count(max, 255) && count(severe, bytes) && count(abs, max * bytes))
    assert.ok(abs >= max && abs >= severe * 3)
    assert.ok(abs <= severe * max + (bytes - severe) * 2)
    assert.equal(max > 2, severe > 0)
    assert.equal(abs === 0, sha[0] === sha[1])
  }
}
export function checkBatch(sheet, records, index, script) {
  assert.equal(sheet.size, size)
  assert.equal(sheet.index, index)
  assert.equal(sheet.samples, 4)
  assert.equal(sheet.script, script)
  assert.ok(digest(sheet.build))
  assert.ok(typeof sheet.browser === 'string' && sheet.browser.length > 0)
  assert.equal(sheet.jobs.length, records.length)
  for (const [k, record] of records.entries()) {
    const item = sheet.jobs[k]
    assert.equal(item.glFirst, (index * batchSize + k) % 2 === 1)
    validatePair(record, item)
  }
}
export function summarizeLarge(rows) {
  const summary = (items) =>
    Object.fromEntries(
      devices.map((dev, i) => {
        const times = items.map((r) => r.ms[i])
        return [dev, { ...stats(times), over1000: times.filter((v) => v > 1000).length }]
      }),
    )
  const summarizePart = (items) => (items.length ? summary(items) : null)
  return {
    scope:
      '2K single-bake diagnostic. Static 4-sample sphere crop, no prior map, per-backend device reused inside a batch. Includes device plan, execution, readback and conversion. Excludes page load, prior 48x48 image, worker transfer, viewport and comparison. Not an editor edit p95.',
    subjects: new Set(rows.map((r) => r.input.id)).size,
    jobs: rows.length * 2,
    all: summary(rows),
    first: summarizePart(rows.filter((r) => r.cold)),
    rest: summarizePart(rows.filter((r) => !r.cold)),
    bothWithin: rows.filter((r) => r.ms.every((t) => t <= 1000)).length,
    empty: rows.filter((r) => r.coverage.some((k) => k === 0)).map((r) => r.input.name),
    coverageDisagreement: rows.filter((r) => r.coverage[0] !== r.coverage[1]).length,
    maxRangeM: Math.max(...rows.flatMap((r) => r.rangeM[0].map((v, i) => Math.abs(v - r.rangeM[1][i])))),
    perMap: Object.fromEntries(
      planes.map((name) => {
        const list = rows.map((r) => r.channels[name])
        const errors = list.map((t) => t.abs / bytes)
        return [
          name,
          {
            meanByteError: stats(errors),
            maxByte: Math.max(...list.map((x) => x.max)),
            overTwo: list.reduce((a, r) => a + r.severe, 0),
            byteCount: bytes * list.length,
            identical: list.filter((x) => x.abs === 0).length,
            overMean1_5: rows.filter((r) => r.channels[name].abs > 1.5 * bytes).map((r) => r.input.name),
          },
        ]
      }),
    ),
    slowest: Object.fromEntries(
      devices.map((api, i) => [
        api,
        rows
          .toSorted((a, b) => b.ms[i] - a.ms[i])
          .slice(0, 10)
          .map((r) => [r.input.name, f(r.ms[i]), r.cold]),
      ]),
    ),
    perFamily: Object.fromEntries(
      [...Map.groupBy(rows, (r) => r.input.family)].map(([k, l]) => [k, summary(l)]),
    ),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.argv[2],
    offline = root === 'offline',
    partial = process.argv.includes('--partial')
  assert.ok(root)
  const subjects = roster()
  const script = hash(readFileSync(url('large-client.mjs')))
  const stored = offline ? lines('large-observations.jsonl') : null
  const sheets = [],
    rows = []
  const number = subjects.length / batchSize
  assert.equal(number, 36)
  if (stored) assert.equal(stored.length, number)
  for (let i = 0; i < number; i++) {
    const path = join(root, 'large', i + '.json')
    if (!offline && partial && !existsSync(path)) continue
    const batch = stored ? stored[i] : read(path)
    checkBatch(batch, subjects.slice(i * batchSize, (i + 1) * batchSize), i, script)
    if (sheets.length)
      for (const k of ['build', 'browser', 'device', 'driver']) assert.equal(batch[k], sheets[0][k])
    sheets.push(batch)
    rows.push(...batch.jobs.map((r, k) => ({ ...r, cold: k === 0 })))
  }
  if (!rows.length) {
    assert.ok(partial)
    console.log('0 completed batches')
    process.exit(0)
  }
  const { browser, build, driver, device } = sheets[0]
  const result = {
    revision: subjects[0].revision,
    script,
    build,
    browser,
    device,
    driver,
    groups: sheets.length,
    batchSize,
    size,
    samples: 4,
    ...summarizeLarge(rows),
  }
  console.log(result.all, {
    empty: result.empty.length,
    pairs: rows.length,
    passingTime: result.bothWithin,
  })
  if (!partial) {
    assert.equal(rows.length, 972)
    const header = [
      'name',
      'family',
      'spanM',
      'deviceFirst',
      'deviceStart',
      'webgpuMs',
      'webgl2Ms',
      'gpuCovered',
      'glCovered',
      ...planes.flatMap((p) => [p + 'MAE', p + 'Max', p + 'Over2']),
    ]
    const table = [
      header,
      ...rows.map((r) => [
        r.input.name,
        r.input.family,
        r.span,
        r.glFirst ? 'webgl2' : 'webgpu',
        r.cold,
        ...r.ms.map(f),
        ...r.coverage,
        ...planes.flatMap((p) => {
          const v = r.channels[p]
          return [f(v.abs / bytes), v.max, v.severe]
        }),
      ]),
    ]
      .map((row) => row.join('\t') + '\n')
      .join('')
    for (const [name, str] of Object.entries({
      'large-observations.jsonl': sheets.map((r) => JSON.stringify(r) + '\n').join(''),
      'large-report.json': JSON.stringify(result, null, 2) + '\n',
      'large.tsv': table,
    })) {
      if (offline) assert.equal(hash(readFileSync(url(name))), hash(str), name)
      else writeFileSync(url(name), str)
    }
  }
}
