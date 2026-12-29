// The self-contained ledgers contain no spatial samples. Keep the raw grids in the offline cache.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { targets, extras } from '../design.mjs'
import { read, lines } from './reference.mjs'
import { distribution, fixed } from './structure.mjs'
import { identity, neighbors, feature } from './identity.mjs'
const [root, option] = process.argv.slice(2)
const output = (name, str) => writeFileSync(new URL(name, import.meta.url), str)
const tsv = (name, rows) =>
  output(name, rows.map((row) => row.map((c) => c ?? '-').join('\t') + '\n').join(''))
const ledger = (name, rows) => output(name, rows.map((row) => JSON.stringify(row) + '\n').join(''))
const group = (items) =>
  Object.fromEntries(
    [...Map.groupBy(items, (x) => x)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, v.length]),
  )
const map = (name) => new Map(lines(name).map((x) => [x.id, x]))
const stats = (items) => distribution(items.filter(Number.isFinite), [0, 0.1, 0.5, 0.9, 1])
const A = map('before/bands.jsonl'),
  ablation = map('ablation.jsonl'),
  pins = map('source.jsonl'),
  decisions = map('response.jsonl')
const old = map('before/development-observations.jsonl'),
  current = map('../development-observations.jsonl')
const scan = (id, stage) => read(join(root, 'score', stage, id + '.json'))
const retained = map('retained.jsonl')
const data = [],
  extra = [],
  seeds = []
const calibration = (p) => {
  const [x, y] = p.extentM,
    h = p.binding.height
  return {
    areaM2: x * y,
    pitchM: Math.max(x, y) / 128,
    resolutionM: p.physical
      ? (h.scaleM * (h.encoding === 'sRGB' ? 2.4 / 1.055 : 1)) / (2 ** p.pngDepth - 1)
      : null,
  }
}
const names = ['appearance', 'frequency', 'color', 'structure', 'relief', 'roughness', 'lighting']
const header = [
  'id',
  'family',
  'metric',
  'stage',
  'A',
  'B',
  'C0',
  'C1',
  'final',
  'sphere',
  ...names,
  'status',
  'reasons',
  'basis',
  'feature',
  'worstRatio',
  'originalP90',
  'beforeP90',
  'afterP90',
  'originalSpanM',
  'afterSpanM',
  'originalGrainM',
  'afterGrainM',
  'originalBranchesM2',
  'afterBranchesM2',
  'oldMargin',
  'newMargin',
  'first',
  'nearestShape',
  'shapeMargin',
  'structureBoth',
  'fitSeed',
]
const scorecard = [header]
for (const [id, , family, , , , , metric, , scope, opponent] of targets) {
  const before = A.get(id),
    p = pins.get(id),
    c = scan(id, 'C1')
  const r = retained.has(id) ? scan(id, 'retained') : decisions.get(id)?.adopted ? scan(id, 'D') : c
  assert.deepEqual(before.reference, r.reference, id)
  assert.deepEqual(before.shape, r.shape, id)
  assert.equal(id, r.id)
  assert.equal(read(join(root, r.stage, id + '.json')).sha256, r.raw)
  if (r.stage === 'D') {
    assert.ok(r.measurement.emss >= c.measurement.emss)
    assert.ok(r.measurement.reasons.every((x) => c.measurement.reasons.includes(x)))
    assert.deepEqual(c.generated.angleDeg, r.generated.angleDeg)
  }
  const cal = calibration(p)
  const primary = feature(metric, r.shape, r.morph, cal, r.lobe, [
    r.reference.coverage,
    r.generated.coverage,
  ])
  const row = { ...r, family, metric, scope, opponent, cal, primary, C1: c.measurement }
  data.push(row)
  if (option === '--seeds') {
    const packet = read(join(root, 'seeds', id + '.json'))
    assert.equal(packet.key, read(join(root, r.stage, id + '.json')).key)
    assert.deepEqual(
      packet.samples.map((s) => s.seed),
      [23, 37, 43, 59, 71],
    )
    for (const sample of packet.samples) assert.equal(sample.morph.threshold, r.shape.threshold, id)
    seeds.push({
      id,
      key: packet.key,
      samples: packet.samples.map(({ morph, ...s }) => ({
        ...s,
        primary: feature(metric, r.shape, morph, cal),
      })),
    })
  }
}
const slots = new Map(data.map((r) => [r.id, r]))
const families = Map.groupBy(data, (r) => r.family)
const pairs = new Map()
for (const a of data) {
  const { id, family, opponent, metric, measurement: m, reference: ref, generated: g, morph, shape } = a
  const before = A.get(id)
  const neighborsByShape = families
    .get(family)
    .filter((b) => id !== b.id)
    .map((b) => [b, neighbors(a, b)])
    .filter(([, d]) => d !== null)
  neighborsByShape.sort(([a, u], [b, v]) => u - v || a.id.localeCompare(b.id))
  const closest = neighborsByShape[0]?.[0]
  a.nearestShape = closest?.id ?? null
  const match = (b) => (b ? identity(a, b) : null)
  a.comparison = { first: match(slots.get(opponent)), nearest: match(closest) }
  if (a.scope === 'peer') {
    let id2 = opponent,
      n = 0
    while (id2 !== id) {
      const b = slots.get(id2)
      assert.ok(b?.scope === 'peer' && ++n < 80)
      const [x, y] = [id, id2].sort()
      pairs.set(x + '/' + y, { a: x, b: y, comparison: identity(slots.get(x), slots.get(y)) })
      id2 = b.opponent
    }
  }
  const own = old.get(id),
    fresh = current.get(id)
  const nearest = a.comparison.nearest
  const record = [
    id,
    family,
    metric,
    a.stage,
    before.measurement.emss,
    before.B.emss,
    ablation.get(id).C0.emss,
    a.C1.emss,
    m.emss,
    m.sphere,
    ...m.scores,
    m.status,
    m.reasons.join(',') || '-',
    a.basis,
    a.primary.result,
    a.primary.max,
    ref.angleDeg?.[2],
    before.generated.angleDeg?.[2],
    g.angleDeg?.[2],
    a.cal.resolutionM ? shape.span : null,
    a.cal.resolutionM ? morph.span : null,
    shape.sizeM?.[1],
    morph.sizeM?.[1],
    shape.branchesM2,
    morph.branchesM2,
    own.margin,
    fresh.margin,
    opponent,
    a.nearestShape,
    nearest?.left.margin,
    nearest?.left.margin == null || nearest?.right.margin == null
      ? null
      : nearest.left.margin > 0 && nearest.right.margin > 0,
    7,
  ]
  assert.equal(record.length, header.length)
  scorecard.push(record)
}
for (const [family, id] of extras) {
  const x = scan(id, 'optics')
  assert.equal(x.id, id)
  extra.push({ ...x, family })
  const row = header.map(
    (k) =>
      ({
        id,
        family,
        metric: 'optical',
        stage: x.stage,
        status: x.status,
        reasons: x.reasons.join(','),
        afterP90: x.generated.angleDeg?.[2],
        fitSeed: 7,
      })[k],
  )
  scorecard.push(row)
}
const study = (rows) => ({
  count: rows.length,
  complete: rows.filter((r) => r.emss !== null).length,
  emss: stats(rows.map((r) => r.emss)),
  sphere: stats(rows.map((r) => r.sphere)),
  component: Object.fromEntries(names.map((k, i) => [k, stats(rows.map((r) => r.scores[i]))])),
  status: group(rows.map((r) => r.status).filter(Boolean)),
  failure: group(rows.flatMap((r) => r.reasons ?? [])),
})
const both = (x, key = 'margin') =>
  !x || x.left[key] == null || x.right[key] == null
    ? 'incomplete'
    : x.left[key] > 0 && x.right[key] > 0
      ? 'closer'
      : 'ambiguous'
const colorRecovery = data.filter((r) => old.get(r.id).margin < 0)
const result = {
  scope: 'development, 128x128, seed 7, analytic lights. No independent acceptance.',
  percentiles: [0, 10, 50, 90, 100],
  A: study([...A.values()].map((r) => r.measurement)),
  B: study([...A.values()].map((r) => r.B)),
  C0: study([...ablation.values()].map((r) => r.C0)),
  C1: study(data.map((r) => r.C1)),
  chosen: study(data.map((r) => r.measurement)),
  decreases: data.filter((r) => r.measurement.emss < A.get(r.id).measurement.emss).map((r) => r.id),
  lostPass: data
    .filter((r) => r.measurement.status !== 'pass' && A.get(r.id).measurement.status === 'pass')
    .map((r) => r.id),
  scoreLost: Object.fromEntries(
    names.map((k, i) => [
      k,
      data.filter((r) => A.get(r.id).measurement.scores[i] >= 80 && r.measurement.scores[i] < 80).length,
    ]),
  ),
  colorRecovery: {
    previous: colorRecovery.length,
    restored: colorRecovery.filter((r) => current.get(r.id).margin > 0).length,
  },
  primary: group(data.map((r) => r.primary.result)),
  first: group(data.map((r) => both(r.comparison.first))),
  nearest: group(data.map((r) => both(r.comparison.nearest))),
  peer: group([...pairs.values()].map((p) => both(p.comparison))),
  peerSingleSignal: group([...pairs.values()].map((p) => both(p.comparison, 'primary'))),
  families: Object.fromEntries(
    [...families].map(([k, items]) => [
      k,
      {
        median: stats(items.map((r) => r.measurement.emss))?.[2],
        ...group(items.map((r) => r.measurement.status)),
      },
    ]),
  ),
  extra: extra.length,
  changedGroups: new Set(data.filter((r) => decisions.has(r.id)).map((r) => r.family)).size,
}
assert.equal(scorecard.length, 904)
assert.equal(pairs.size, 166)
assert.equal(data.length, 878)
assert.equal(families.size, 47)
assert.equal(extra.length, 25)
assert.deepEqual(result.lostPass, [])
assert.equal(result.colorRecovery.previous, 61)
tsv('scorecard.tsv', scorecard)
ledger('after.jsonl', data.concat(extra))
ledger('peer.jsonl', [...pairs.values()])
if (option === '--seeds') {
  const runs = seeds.flatMap((s) => s.samples)
  const stats = {
    count: runs.length,
    allPass: seeds.filter((r) => r.samples.every((s) => s.status === 'pass')).length,
    worst: study(seeds.map((r) => [...r.samples].sort((a, b) => a.emss - b.emss)[0])),
    each: study(runs),
    p90AbsoluteErrorDeg: distribution(
      seeds
        .flatMap((r) =>
          r.samples.map((s) =>
            s.angle == null || !slots.get(r.id).reference.angleDeg
              ? null
              : Math.abs(s.angle - slots.get(r.id).reference.angleDeg[2]),
          ),
        )
        .filter(Number.isFinite),
      [0.5, 0.9, 0.99, 1],
    ),
  }
  ledger('seeds.jsonl', seeds)
  output('seed-report.json', JSON.stringify(stats, null, 2) + '\n')
}
output('report.json', JSON.stringify(result, null, 2) + '\n')
console.log(
  JSON.stringify({
    status: result.chosen.status,
    emss: result.chosen.emss,
    regressions: result.decreases,
    primary: result.primary,
    peer: result.peer,
    nearest: result.nearest,
    groups: result.changedGroups,
  }),
)
