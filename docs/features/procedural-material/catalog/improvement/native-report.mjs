import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { hash, read, lines } from './reference.mjs'
const [root, partial] = process.argv.slice(2)
const load = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const script = hash(load('native-client.mjs') + '\n' + load('native-stats.mjs'))
const revision = JSON.parse(load('bytes.json')).catalogRevision
const grades = new Map(lines('after.jsonl').map((r) => [r.id, r]))
const profiles = new Map(lines('source.jsonl').map((r) => [r.id, r]))
const card = new Map(JSON.parse(load('native-cards.json')).map((r) => [r.id, r]))
const round = (x) => Number(x.toFixed(5))
const summary = (arr) => {
  const values = arr.sort((a, b) => a - b)
  assert.ok(values.length && values.every(Number.isFinite))
  return {
    n: values.length,
    mean: round(values.reduce((s, n) => s + n, 0) / values.length),
    median: round(values[Math.ceil(0.5 * values.length) - 1]),
    p90: round(values[Math.ceil(0.9 * values.length) - 1]),
    max: round(values.at(-1)),
  }
}
const sets = partial === '--webgpu' ? ['webgpu'] : ['webgpu', 'webgl2']
const results = [],
  raw = []
const browsers = new Set()
for (const row of lines('native-source.jsonl')) {
  const { id, width, height, profile, extentM } = row
  const { stage, family, metric } = grades.get(id)
  const target = profile.angles[2]
  const readProfile = (backend, side) => {
    const r = read(join(root, 'native', backend, side, id + '.json'))
    const { digest, key } = read(join(root, side === 'before' ? 'A' : stage, id + '.json'))
    assert.deepEqual(
      [r.revision, r.key, r.digest, r.side, r.script, r.backend, r.width, r.height, r.extentM, r.id],
      [revision, key, digest, side, script, backend, width, height, extentM, id],
    )
    assert.equal(r.profile.negativeZ + r.profile.undefined, 0, id)
    assert.ok(r.profile.visible > 0 && r.profile.visible <= width * height)
    if (metric !== 'opening' && !row.mask) assert.equal(width * height, r.profile.visible, id)
    browsers.add(r.browser)
    raw.push(r)
    return r.profile
  }
  const record = {
    id,
    width,
    height,
    extentM,
    family,
    metric,
    normalStrength: profiles.get(id).binding.normal,
    reference: target,
    negativeZ: profile.negativeZ,
    unmatchedCutout: metric === 'opening' && !row.mask,
  }
  for (const backend of sets) {
    const before = readProfile(backend, 'before'),
      after = readProfile(backend, 'after')
    const A = before.angles[2],
      B = after.angles[2],
      e0 = round(Math.abs(A - target)),
      e1 = round(Math.abs(B - target))
    record[backend] = {
      before: A,
      after: B,
      errorA: e0,
      errorB: e1,
      delta: round(e1 - e0),
      bias: round(B - target),
      valid: !profile.negativeZ && !profile.undefined && !record.unmatchedCutout,
    }
    if (card.has(id)) {
      const c = card.get(id)
      for (const [i, value] of [A, B].entries()) {
        const exact = c.samples[i].statistics.angleDeg[2]
        record[backend][i ? 'cpuDeltaAfter' : 'cpuDeltaBefore'] = round(Math.abs(value - exact))
      }
    }
  }
  results.push(record)
}
assert.equal(browsers.size, 1)
assert.equal(results.length, 878)
const eligible = results.filter((r) => r.webgpu.valid)
const aggregate = (rows, backend) => {
  const r = rows.map((row) => row[backend])
  if (!r.length) return null
  return {
    count: r.length,
    closer: r.filter((x) => x.delta < 0).length,
    farther: r.filter((x) => x.delta > 0).length,
    ties: r.filter((x) => x.delta === 0).length,
    before: summary(r.map((x) => x.errorA)),
    after: summary(r.map((x) => x.errorB)),
    bias: summary(r.map((x) => x.bias)),
    over15deg: r.filter((x) => x.errorB > 15).length,
  }
}
const by = (x) =>
  Object.fromEntries(
    [...Map.groupBy(eligible, (r) => r[x])]
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
      .map(([k, r]) => [k, aggregate(r, 'webgpu')]),
  )
const report = {
  revision,
  script,
  format:
    'lossless tangent source vs single-sample RGBA8 preview on matched full UV grid. Absolute P90 error in degrees. Diagnostic, no EMSS approval.',
  browsers: [...browsers],
  conditions: raw.length,
  perSide: results.length,
  rectangular: results.filter((r) => r.width !== r.height).length,
  negative: results.filter((r) => r.negativeZ).length,
  unmatched: results.filter((r) => r.unmatchedCutout).map((r) => r.id),
  incomplete: results.length - eligible.length,
  controls: results.filter((r) => card.has(r.id)),
  normalStrengthNotOne: results.filter((r) => r.normalStrength !== 1).length,
  paired: Object.fromEntries(sets.map((backend) => [backend, aggregate(eligible, backend)])),
  family: by('family'),
  metric: by('metric'),
  regressions: eligible
    .filter((r) => r.webgpu.delta > 0)
    .sort((a, b) => b.webgpu.delta - a.webgpu.delta)
    .slice(0, 15),
}
console.log(
  JSON.stringify({
    paired: report.paired,
    negative: report.negative,
    unmatched: report.unmatched,
    regressions: report.regressions.slice(0, 5).map((r) => [r.id, r.webgpu.delta]),
  }),
)

if (sets.length === 2) {
  const columns = [
    'id',
    'family',
    'metric',
    'width',
    'height',
    'normalStrength',
    'reference',
    'negativeZ',
    'unmatchedCutout',
    'webgpuBefore',
    'webgpuAfter',
    'errorBefore',
    'errorAfter',
    'errorChange',
    'webgl2Before',
    'webgl2After',
    'outcome',
  ]
  const output = [columns]
  const cross = []
  for (const r of results) {
    const a = r.webgpu,
      b = r.webgl2
    for (const k of ['before', 'after']) cross.push(round(Math.abs(a[k] - b[k])))
    const outcome = !a.valid ? 'incomplete' : a.delta === 0 ? 'tie' : a.delta < 0 ? 'closer' : 'farther'
    output.push([
      r.id,
      r.family,
      r.metric,
      r.width,
      r.height,
      r.normalStrength,
      r.reference,
      r.negativeZ,
      r.unmatchedCutout,
      a.before,
      a.after,
      a.errorA,
      a.errorB,
      a.delta,
      b.before,
      b.after,
      outcome,
    ])
  }
  report.deviceDifference = summary(cross)
  report.fullPrecisionControls = summary(
    report.controls.flatMap((r) => sets.flatMap((k) => [r[k].cpuDeltaBefore, r[k].cpuDeltaAfter])),
  )
  report.raster = summary(results.map((r) => r.width * r.height))
  report.cells = results.reduce((s, r) => s + r.width * r.height, 0)
  report.outcomeDisagreement = eligible
    .filter((r) => Math.sign(r.webgpu.delta) !== Math.sign(r.webgl2.delta))
    .map((r) => r.id)
  const save = (name, text) => writeFileSync(new URL(name, import.meta.url), text)
  save('native-observations.jsonl', raw.map((r) => JSON.stringify(r) + '\n').join(''))
  save('native-report.json', JSON.stringify(report, null, 2) + '\n')
  save('native-slope.tsv', output.map((cols) => cols.join('\t') + '\n').join(''))
}
