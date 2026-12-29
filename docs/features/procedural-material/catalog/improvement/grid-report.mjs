// Full-grid development evidence. Grades come from compareMaterial before
// rounding. Keep incomplete cases in the denominator and identity-based joins.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { read, lines, hash } from './reference.mjs'
const url = (path) => new URL(path, import.meta.url)
const labels = ['appearance', 'frequency', 'color', 'structure', 'relief', 'roughness', 'lighting']
const apis = ['webgpu', 'webgl2']
const mapById = (file) => new Map(lines(file).map((r) => [r.id, r]))
const f = (x) => +x.toFixed(5)
const percentile = (values) => {
  const a = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!a.length) return null
  const at = (p) => a[Math.ceil(a.length * p) - 1]
  return { n: a.length, min: a[0], p10: at(0.1), median: at(0.5), p90: at(0.9), max: a.at(-1) }
}
const grouped = (rows, key, fn) =>
  Object.fromEntries([...Map.groupBy(rows, (r) => r[key])].map(([k, v]) => [k, fn(v)]))
function summarize(rows, backend) {
  const pairs = rows.map((r) => r.samples.filter((s) => s.backend === backend))
  const stage = (i) => {
    const list = pairs.map((pair) => pair[i])
    return {
      count: list.length,
      pass: list.filter((s) => s.status === 'pass').length,
      fail: list.filter((s) => s.status === 'fail').length,
      incomplete: list.filter((s) => s.status === 'incomplete').length,
      emss: percentile(list.map((s) => s.emss)),
      misses: Object.fromEntries(
        [
          ...Map.groupBy(
            list.flatMap((s) => s.reasons),
            (x) => x,
          ),
        ].map(([k, a]) => [k, a.length]),
      ),
      components: Object.fromEntries(
        labels.map((k, i) => [k, percentile(list.map((s) => s.scores[i]))]),
      ),
      occlusionMeanQuantileError: percentile(list.map((s) => s.aoError)),
    }
  }
  const usable = pairs.filter(([a, b]) => Number.isFinite(a.emss) && Number.isFinite(b.emss))
  const delta = usable.map(([a, b]) => f(b.emss - a.emss))
  return {
    before: stage(0),
    after: stage(1),
    changes: percentile(delta),
    improved: delta.filter((x) => x > 0).length,
    decreased: delta.filter((x) => x < 0).length,
    ties: delta.filter((x) => x === 0).length,
    gained: pairs.filter(([a, b]) => a.status !== 'pass' && b.status === 'pass').length,
    lost: rows
      .filter((_, i) => pairs[i][0].status === 'pass' && pairs[i][1].status !== 'pass')
      .map((r) => r.id),
    lostComponents: Object.fromEntries(
      labels.map((name, i) => [
        name,
        pairs.filter(([a, b]) => a.scores[i] >= 80 && Number.isFinite(b.scores[i]) && b.scores[i] < 80)
          .length,
      ]),
    ),
  }
}
export function summarizeGrid(rows, small, initial) {
  const gpu = rows.map((r) => r.samples.slice(0, 2)),
    gl = rows.map((r) => r.samples.slice(2, 4))
  const backend = Object.fromEntries(apis.map((a) => [a, summarize(rows, a)]))
  const delta = [],
    mismatch = [],
    different = [],
    cpu = []
  const controls = new Map(initial.map((r) => [r.id, r]))
  const outcomes = []
  for (const [i, r] of rows.entries()) {
    const coarse = small.get(r.id).measurement
    const x = gpu[i],
      y = gl[i]
    for (let k = 0; k < 2; k++) {
      const a = x[k],
        b = y[k]
      if (a.raw !== b.raw) different.push([r.id, k])
      if (a.status !== b.status) mismatch.push([r.id, k, a.status, b.status])
      if (a.emss !== null && b.emss !== null) delta.push(f(Math.abs(a.emss - b.emss)))
      const c = controls.get(r.id)?.samples[k]
      if (c)
        cpu.push({
          id: r.id,
          side: a.side,
          control: c.grade.emss,
          webgpu: a.emss,
          webgl2: b.emss,
          p90: [c.statistics.angleDeg[2], a.p90, b.p90],
        })
    }
    outcomes.push({ id: r.id, from: coarse.status, to: x[1].status, old: coarse.emss, high: x[1].emss })
  }
  const count = rows.length
  const digest = rows.map((r) => r.observer)
  assert.equal(new Set(digest).size, 1)
  const smallStats = (part) => {
    const summary = summarize(part, 'webgpu')
    return {
      n: part.length,
      complete: summary.changes?.n ?? 0,
      pass: summary.after.pass,
      before: summary.before.emss?.median ?? null,
      after: summary.after.emss?.median ?? null,
      improved: summary.improved,
      decreased: summary.decreased,
    }
  }
  const weakest = rows
    .filter((r) => Number.isFinite(r.samples[1].emss))
    .sort((a, b) => a.samples[1].emss - b.samples[1].emss)
  const decrease = ([a, b]) => f(b.emss - a.emss)
  return {
    scope:
      'development only, full UV plane, matched linear float32, seed 7, analytic lighting. Raw tangent normal, not the Blender strength modifier.',
    revision: rows[0].revision,
    observer: digest[0],
    script: rows[0].script,
    browsers: [...new Set(rows.map((r) => r.browser))],
    count,
    jobs: count * 4,
    cells: rows.reduce((s, r) => s + r.width * r.height, 0),
    backend,
    allComparisonsIdentical: !different.length,
    differentFloats: different.length,
    emssDeviceGap: percentile(delta),
    statusDifferences: mismatch,
    primaryStrength: smallStats(rows.filter((r) => r.source.rawNormalStrength === 1)),
    cpu,
    changeFrom128: grouped(outcomes, 'from', (list) => grouped(list, 'to', (xs) => xs.length)),
    family: grouped(rows, 'family', smallStats),
    metric: grouped(rows, 'metric', smallStats),
    lowest: weakest.slice(0, 12).map((r) => [r.id, r.samples[1].emss, r.samples[1].reasons]),
    decreases: weakest
      .sort((a, b) => decrease(a.samples) - decrease(b.samples))
      .slice(0, 12)
      .map((r) => [r.id, decrease(r.samples)]),
  }
}
export function table(rows, small, originals) {
  const cols = [
    'id',
    'family',
    'metric',
    'width',
    'height',
    'before128',
    'after128',
    'at128',
    'before1k',
    'after1k',
    'status',
    'reasons',
    ...labels,
    'webgl2Before',
    'webgl2After',
    'webgl2Status',
    'normalStrength',
    'referenceP90',
    'beforeP90',
    'afterP90',
    'negativeZ',
    'missingMask',
    'aoError',
    'aoBefore',
  ]
  const body = rows.map((r) => {
    const {
      id,
      family,
      metric,
      width,
      height,
      samples: [a, b, c, d],
      source,
    } = r
    const low = small.get(id),
      pin = originals.get(id)
    return [
      id,
      family,
      metric,
      width,
      height,
      low.oldEmss,
      low.measurement.emss,
      low.measurement.status,
      a.emss,
      b.emss,
      b.status,
      b.reasons.join(','),
      ...b.scores,
      c.emss,
      d.emss,
      d.status,
      source.rawNormalStrength,
      pin.profile.angles[2],
      a.p90,
      b.p90,
      source.negativeZ,
      source.missingMask,
      b.aoError,
      a.aoError,
    ]
  })
  return [cols, ...body].map((row) => row.map((v) => v ?? '-').join('\t') + '\n').join('')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [root, arg] = process.argv.slice(2)
  const partial = arg === '--partial',
    offline = root === 'offline'
  const pin = mapById('native-source.jsonl'),
    small = mapById('after.jsonl'),
    sources = mapById('source.jsonl')
  const coarse = readFileSync(url('scorecard.tsv'), 'utf8').trim().split('\n').slice(1)
  for (const line of coarse) {
    const [id, , , , previous] = line.split('\t')
    small.get(id).oldEmss = previous
  }
  const graphs = new Map(lines('frozen-graphs.jsonl').map((o) => [[o.stage, o.name].join('/'), o]))
  const rows = [],
    folder = join(root, 'inspection', 'gpu')
  const saved = offline ? mapById('grid-observations.jsonl') : null
  const cpu = read(url('native-cards.json'))
  const revision = read(url('bytes.json')).catalogRevision
  const script = hash(readFileSync(url('grid-client.mjs')))
  const missing = []
  for (const [id, basis] of pin) {
    const path = join(folder, id + '.json')
    if (!offline && !existsSync(path)) {
      missing.push(id)
      continue
    }
    const r = offline ? saved.get(id) : read(path)
    const { family, metric } = small.get(id)
    assert.deepEqual(
      [r.id, r.revision, r.family, r.metric, r.width, r.height, r.extentM, r.script, r.transfer],
      [id, revision, family, metric, basis.width, basis.height, basis.extentM, script, 'checked'],
      id,
    )
    assert.equal(r.sourceHash, hash(JSON.stringify(sources.get(id))))
    assert.equal(r.basisHash, hash(JSON.stringify(basis)))
    assert.equal(r.samples.length, 4)
    const { source, samples } = r
    assert.equal(source.negativeZ, basis.profile.negativeZ)
    const images = [source.images, samples[0].images, samples[1].images]
    for (const [i, p] of images.entries()) {
      assert.match(p.webp, /^[a-f0-9]{64}$/)
      if (!offline && arg !== '--summary') {
        const bytes = readFileSync(join(folder, id + '-' + ['original', 'before', 'after'][i] + '.webp'))
        assert.equal(bytes.length, p.length)
        assert.equal(hash(bytes), p.webp)
      }
    }
    for (const [k, s] of samples.entries()) {
      const g = graphs.get((k % 2 ? 'final' : 'A') + '/' + id)
      assert.deepEqual(
        [s.key, s.digest, s.backend, s.side],
        [g.key, g.digest, apis[Math.floor(k / 2)], k % 2 ? 'after' : 'before'],
      )
      assert.match(s.raw, /^[0-9a-f]{64}$/)
      assert.ok(s.visible > 0 && s.visible <= r.width * r.height && s.p90 >= 0 && s.p90 <= 90)
      assert.ok(['incomplete', 'pass', 'fail'].includes(s.status))
      assert.equal(s.scores.length, 7)
      assert.equal(s.emss === null, s.status === 'incomplete')
      if (source.negativeZ || source.missingMask || !sources.get(id).physical)
        assert.equal(s.status, 'incomplete', id)
    }
    rows.push(r)
  }
  if (!partial) assert.deepEqual(missing, [])
  assert.ok(rows.length)
  const summary = summarizeGrid(rows, small, cpu)
  const ledgers = {
    'grid-observations.jsonl': rows.map((r) => JSON.stringify(r) + '\n').join(''),
    'grid-report.json': JSON.stringify(summary, null, 2) + '\n',
    'grid-score.tsv': table(rows, small, pin),
  }
  if (!partial) {
    assert.equal(rows.length, 878)
    for (const [key, text] of Object.entries(ledgers)) {
      if (offline) assert.equal(hash(text), hash(readFileSync(url(key))))
      else writeFileSync(url(key), text)
    }
  }
  console.log(
    JSON.stringify({
      count: rows.length,
      different: summary.differentFloats,
      gap: summary.emssDeviceGap,
      status: summary.statusDifferences.length,
      medians: [summary.backend.webgpu.before.emss, summary.backend.webgpu.after.emss],
      outcomes: summary.changeFrom128,
    }),
  )
}
