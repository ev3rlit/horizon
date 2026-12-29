// Diagnose the existing grade. Reuse the two disjoint frequency error terms,
// never modify an observation, rescore a material, or choose an alternative.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { targets } from '../design.mjs'
import { hash, lines, read } from './reference.mjs'
import { compare } from './negative.mjs'

const url = (path) => new URL(path, import.meta.url)
const f = (x) => +x.toFixed(5)
const med = (items) => {
  const a = items.filter(Number.isFinite).toSorted((a, b) => a - b)
  return a[Math.ceil(a.length / 2) - 1] ?? null
}
const count = (a, test) => a.filter(test).length
const group = (rows, key) =>
  Object.fromEntries(
    [...Map.groupBy(rows, (x) => x[key])]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, items]) => [k, describe(items)]),
  )
export function frequency(sample) {
  const observed = sample.scores[1]
  const { lumaEnergyTV: luma, normalEnergyTV: normal } = sample.diagnostics
  if (sample.status === 'incomplete') {
    assert.equal(sample.emss, null)
    return { cause: 'incomplete', luma: luma ?? null, normal: normal ?? null }
  }
  assert.ok(['fail', 'pass'].includes(sample.status))
  assert.ok([luma, normal].every((x) => Number.isFinite(x) && x >= 0 && x <= 1))
  assert.ok(Number.isFinite(observed))
  // research-quality.ts uses 100 - 20*mean(luma/.20, normal/.20).
  assert.ok(
    Math.abs(observed - Math.max(0, 100 - 50 * (luma + normal))) < 0.0001,
    'inconsistent spatial frequency score',
  )
  const misses = sample.reasons.includes('frequency.below80')
  if (Math.abs(observed - 80) > 0.0001) assert.equal(misses, observed < 80)
  // Seven significant digits are saved for the total variation of each energy histogram.
  // A term too close to 0.4 cannot by itself prove the ceiling.
  const l = luma > 0.400001,
    n = normal > 0.400001
  const cause = !misses
    ? 'within'
    : l && n
      ? 'both'
      : l
        ? 'luminance'
        : n
          ? 'normal'
          : Math.abs(luma - 0.4) <= 0.000001 || Math.abs(normal - 0.4) <= 0.000001
            ? 'boundary'
            : 'joint'
  return {
    cause,
    luma,
    normal,
    luminanceCeiling: f(100 - 50 * luma),
    normalCeiling: f(100 - 50 * normal),
  }
}
export function describe(rows) {
  const usable = rows.filter((x) => x.cause !== 'incomplete')
  const missed = usable.filter((x) => x.cause !== 'within')
  const primaryNeeded = count(rows, (r) => r.control !== null && r.control > 0)
  return {
    n: rows.length,
    complete: usable.length,
    before: med(usable.map((x) => x.before)),
    after: med(usable.map((x) => x.after)),
    pass: count(usable, (r) => r.status === 'pass'),
    decreased: count(usable, (r) => r.after < r.before),
    pass128: count(rows, (r) => r.low === 'pass'),
    lostFrom128: count(usable, (r) => r.low === 'pass' && r.status === 'fail'),
    incompleteFrom128: count(rows, (r) => r.low === 'pass' && r.status === 'incomplete'),
    failedFrequency: missed.length,
    blockers: Object.fromEntries(
      ['luminance', 'normal', 'both', 'joint', 'boundary'].map((k) => [
        k,
        count(missed, (r) => r.cause === k),
      ]),
    ),
    onlyFrequency: count(missed, (r) => r.reasons === 'frequency.below80'),
    frequencyDespiteRelief: count(missed, (r) => r.relief >= 80),
    medianLuma: med(usable.map((r) => r.luma)),
    medianNormal: med(usable.map((r) => r.normal)),
    control128: {
      higherWithLayout: primaryNeeded,
      lowerWithLayout: count(rows, (r) => r.control !== null && r.control < 0),
    },
  }
}
const map = (name) => {
  const data = lines(name),
    result = new Map(data.map((r) => [r.id, r]))
  assert.equal(result.size, data.length)
  return result
}
function analyze(root) {
  const check = root === 'offline'
  const data = check || root === 'collect' ? map('grid-observations.jsonl') : null
  const previous = map('before/development-observations.jsonl')
  const small = map('after.jsonl')
  const baseline = map('negative-observations.jsonl')
  const declared = new Map(
    lines('frozen-graphs.jsonl')
      .filter((x) => x.stage === 'final')
      .map((x) => [x.name, x]),
  )
  const records = []
  for (const [id, , family, route, layout, secondary, joinMode, , , scope] of targets) {
    if (!data && !existsSync(join(root, 'inspection/gpu', id + '.json'))) continue
    const high = data ? data.get(id) : read(join(root, 'inspection/gpu', id + '.json'))
    if (!data && high.transfer !== 'checked') continue
    assert.equal(high.transfer, 'checked')
    const [a, b, c, d] = high.samples
    const low = small.get(id)
    assert.equal(high.id, id)
    assert.equal(high.family, family)
    assert.equal(b.key, declared.get(id).key)
    assert.equal(b.digest, low.digest)
    assert.deepEqual(
      [a.backend, a.side, b.backend, b.side, c.backend, c.side, d.backend, d.side],
      ['webgpu', 'before', 'webgpu', 'after', 'webgl2', 'before', 'webgl2', 'after'],
    )
    const ablation = compare(low, baseline.get(id), b.key)
    const primary = ablation.removed.split('.')[1].split('@')[0]
    assert.ok(layout === primary || (layout === 'joint' && ['herringbone', 'basket'].includes(primary)))
    const side = frequency(b),
      other = frequency(d)
    const terms = frequency(a)
    records.push({
      id,
      family,
      route,
      primary,
      secondary,
      join: joinMode,
      stage: low.stage,
      scope,
      previousMiss: previous.get(id).margin < 0,
      primaryWithin: low.primary.result,
      low: low.measurement.status,
      control: ablation.contribution,
      before: a.emss,
      after: b.emss,
      status: b.status,
      reasons: b.reasons.join(','),
      frequency: b.scores[1],
      relief: b.scores[4],
      oldLuma: terms.luma,
      oldNormal: terms.normal,
      ...side,
      glCause: other.cause,
    })
  }
  const all = describe(records)
  console.log(all)
  if (!data) return
  assert.equal(data.size, 878)
  assert.equal(records.length, 878)
  const total = read(url('grid-report.json')).backend.webgpu
  assert.equal(all.complete, total.after.emss.n)
  assert.equal(all.pass, total.after.pass)
  assert.equal(all.decreased, total.decreased)
  assert.equal(all.failedFrequency, total.after.misses['frequency.below80'] ?? 0)
  const summary = {
    scope:
      'Native-grid frequency diagnosis on complete WebGPU comparisons. Fixed seed 7. Same candidate. A bound on a single grade, not a prediction or a new observation. A group membership does not establish causation.',
    revision: read(url('grid-report.json')).revision,
    inputs: Object.fromEntries(
      [
        'grid-observations.jsonl',
        'after.jsonl',
        'negative-observations.jsonl',
        'before/development-observations.jsonl',
        '../targets-878.tsv',
      ].map((file) => [file, hash(readFileSync(url(file)))]),
    ),
    all,
    deviceDisagreements: records.filter((r) => r.cause !== r.glCause).map((x) => x.id),
    previousMisses: describe(records.filter((r) => r.previousMiss)),
    closeDescriptions: describe(records.filter((r) => r.scope === 'peer')),
    lowerWithLayout: describe(records.filter((r) => r.control !== null && r.control < 0)),
    byPrimary: group(records, 'primary'),
    bySecondary: group(records, 'secondary'),
    byJoin: group(records, 'join'),
    byRoute: group(records, 'route'),
    byStage: group(records, 'stage'),
  }
  assert.deepEqual(
    [summary.previousMisses.n, summary.closeDescriptions.n, Object.keys(summary.byRoute).length],
    [61, 80, 148],
  )
  const keys = [...new Set(records.flatMap((x) => Object.keys(x)))]
  const table =
    keys.join('\t') + '\n' + records.map((r) => keys.map((k) => r[k] ?? '-').join('\t') + '\n').join('')
  for (const [name, output] of Object.entries({
    'impact.tsv': table,
    'impact.json': JSON.stringify(summary, null, 2) + '\n',
  })) {
    if (check) assert.equal(hash(readFileSync(url(name))), hash(output))
    else writeFileSync(url(name), output)
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const input = process.argv[2]
  assert.ok(input)
  analyze(input)
}
