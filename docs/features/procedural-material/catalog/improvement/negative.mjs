// K17. A fixed negative control is diagnostic. Never select a mutation by score.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { read, lines, hash } from './reference.mjs'
const where = (name) => new URL(name, import.meta.url)
const summary = (x) => {
  const a = x.filter(Number.isFinite).sort((a, b) => a - b)
  return a.length
    ? {
        n: a.length,
        min: a[0],
        p10: a[Math.ceil(a.length * 0.1) - 1],
        median: a[Math.ceil(a.length * 0.5) - 1],
        p90: a[Math.ceil(a.length * 0.9) - 1],
        max: a.at(-1),
      }
    : null
}
const difference = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? +(a - b).toFixed(5) : null)
const fields = ['appearance', 'frequency', 'color', 'structure', 'relief', 'roughness', 'lighting']
const matching = (array, predicate) => array.filter(predicate).length
const grouped = (rows, key, summarize) =>
  Object.fromEntries([...Map.groupBy(rows, (r) => r[key])].map(([k, g]) => [k, summarize(g)]))
export function compare(a, b, key) {
  assert.deepEqual([b.id, b.key, b.base], [a.id, key, a.raw])
  assert.match(b.removed, /^motif\.[a-z]+@\d+$/)
  assert.ok(['inside', 'outside', 'incomplete'].includes(b.primary.result))
  assert.equal(b.changes.length, 4)
  assert.ok(Number.isSafeInteger(b.ports.profile) && b.ports.profile > 0)
  assert.ok(
    b.changes.every(
      (v) =>
        Number.isInteger(v.unequal) &&
        v.unequal >= 0 &&
        v.unequal <= 4 * 128 * 128 &&
        Number.isFinite(v.max) &&
        v.max >= v.mean &&
        v.unequal > 0 === v.max > 0 &&
        v.mean >= 0,
    ),
  )
  assert.match(b.raw, /^[a-f0-9]{64}$/)
  const x = a.measurement,
    y = b.measurement
  assert.ok(['pass', 'fail', 'incomplete'].includes(y.status))
  assert.equal(y.scores.length, 7)
  assert.ok(y.scores.every((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 100)))
  assert.equal(y.status === 'pass', y.reasons.length === 0)
  assert.equal(
    y.status === 'incomplete',
    y.scores.some((v) => v === null),
  )
  if (y.status === 'pass') assert.ok(y.emss >= 90 && y.scores.every((v) => v >= 80))
  if (y.emss !== null) assert.ok(Number.isFinite(y.emss) && y.emss >= 0 && y.emss <= 100)
  assert.equal(y.status === 'incomplete', y.emss === null)
  return {
    id: a.id,
    family: a.family,
    metric: a.metric,
    removed: b.removed,
    full: x.emss,
    without: y.emss,
    contribution: difference(x.emss, y.emss),
    sphere: difference(x.sphere, y.sphere),
    retained: x.status === 'pass',
    survives: y.status === 'pass',
    feature: a.primary.result,
    ablated: b.primary.result,
    signal: difference(b.primary.max, a.primary.max),
    changes: b.changes.map((c) => c.unequal),
    improved: fields.map((_, i) => difference(x.scores[i], y.scores[i])),
  }
}
export function summarizeNegative(rows) {
  const measured = rows.filter((r) => r.contribution !== null)
  const above = measured.filter((r) => r.retained)
  return {
    n: rows.length,
    unchangedPlanes: matching(rows, (r) => r.changes.every((x) => x === 0)),
    contribution: summary(measured.map((r) => r.contribution)),
    aids: matching(measured, (r) => r.contribution > 0),
    ties: matching(measured, (r) => r.contribution === 0),
    hurts: matching(measured, (r) => r.contribution < 0),
    underOnePoint: matching(measured, (r) => Math.abs(r.contribution) < 1),
    passesWithLayout: above.length,
    stillPasses: matching(above, (r) => r.survives),
    passesOnlyWithLayout: matching(above, (r) => !r.survives),
    passesOnlyWithoutLayout: matching(measured, (r) => !r.retained && r.survives),
    primaryWithin: matching(rows, (r) => r.feature === 'inside'),
    primaryLost: matching(rows, (r) => r.feature === 'inside' && r.ablated === 'outside'),
    primaryInconclusive: matching(rows, (r) => r.feature === 'inside' && r.ablated === 'incomplete'),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.argv[2],
    offline = root === 'offline',
    partial = process.argv.includes('--partial')
  const sources = new Set(lines('source.jsonl').map((r) => r.id))
  const keys = new Map(
    lines('frozen-graphs.jsonl')
      .filter((r) => r.stage === 'final')
      .map((r) => [r.name, r.key]),
  )
  const saved = offline ? new Map(lines('negative-observations.jsonl').map((r) => [r.id, r])) : null
  const pairs = [],
    data = []
  for (const a of lines('after.jsonl').filter((r) => sources.has(r.id))) {
    const path = join(root, 'negative', a.id + '.json')
    if (!offline && partial && !existsSync(path)) continue
    const b = offline ? saved.get(a.id) : read(path)
    data.push(b)
    pairs.push(compare(a, b, keys.get(a.id)))
  }
  assert.ok(pairs.length)
  const scope =
    'K17, seed 7, 128x128. Full minus no primary motif. Fix layout to fill 1, profile 0.5, pass UV through. Other calls remain. No refit. Not a candidate.'
  const report = {
    scope,
    all: summarizeNegative(pairs),
    sphereContribution: summary(pairs.map((r) => r.sphere)),
    components: Object.fromEntries(
      fields.map((name, i) => [name, summary(pairs.map((r) => r.improved[i]))]),
    ),
    byCall: grouped(pairs, 'removed', summarizeNegative),
    byMetric: grouped(pairs, 'metric', summarizeNegative),
    byFamily: grouped(pairs, 'family', summarizeNegative),
    primary: grouped(pairs, 'feature', (xs) => grouped(xs, 'ablated', (g) => g.length)),
    largestLossWithLayout: pairs
      .filter((p) => p.contribution < 0)
      .sort((a, b) => a.contribution - b.contribution)
      .slice(0, 15)
      .map((r) => [r.id, r.contribution]),
  }
  console.log(report.all)
  if (!partial) {
    assert.equal(pairs.length, 878)
    const header = [
      'id',
      'family',
      'metric',
      'removed',
      'full',
      'without',
      'contribution',
      'sphere',
      'retained',
      'survives',
      'feature',
      'ablated',
      'signal',
      'changes',
    ]
    const table = [
      [...header, ...fields],
      ...pairs.map((r) => [...header.map((k) => r[k]), ...r.improved]),
    ]
      .map((line) => line.map((v) => v ?? '-').join('\t') + '\n')
      .join('')
    for (const [key, text] of Object.entries({
      'negative-observations.jsonl': data.map((v) => JSON.stringify(v) + '\n').join(''),
      'negative.tsv': table,
      'negative-report.json': JSON.stringify(report, null, 2) + '\n',
    })) {
      if (offline) assert.equal(hash(readFileSync(where(key))), hash(text))
      else writeFileSync(where(key), text)
    }
  }
}
