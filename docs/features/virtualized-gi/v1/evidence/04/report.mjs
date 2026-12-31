// Compact loss-aware report. Raw rows stay in raw/<label>, details and failures in timing/<label>.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { fixture, hash } from '../03/collect.mjs'
import { dist } from './ledger.mjs'
const path = (...parts) => join(import.meta.dirname, ...parts)
const read = (f) => JSON.parse(f.endsWith('.gz') ? gunzipSync(readFileSync(f)) : readFileSync(f))
const run = (dir, suffix) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(suffix))
        .sort()
        .map((f) => read(join(dir, f)))
    : []
const median = (a) => {
  const b = [...a].sort((x, y) => x - y)
  return (b[Math.floor((b.length - 1) / 2)] + b[Math.floor(b.length / 2)]) / 2
}
export function quality(root, label, api) {
  const base = join(root, 'quality', label, api)
  const trial = label.match(/-S([23])$/)?.[1] ?? '1'
  const views = [],
    guards = [],
    score = { structure: [], desert: [] }
  for (const spec of fixture.views) {
    const file = join(base, spec.id + '.json')
    if (!existsSync(file)) continue
    const q = read(file)
    assert(q.api === api && q.observation === spec.id)
    const row = read(join(base, 'receipts', 'standalone-' + api + '-' + spec.id + '-V-' + trial + '-layers.json'))
    assert.equal(row.build, q.build)
    const { visible, covered, ratio, mismatchesV } = q.coverage
    const { demanded, published, support, virtual, budget } = row.execution
    views.push({
      id: spec.id,
      visible,
      covered,
      ratio,
      mismatchesV,
      demanded,
      published,
      support,
      observed: virtual.observed,
      deferred: virtual.deferredPixels,
      budget,
      startup: row.startupMs,
      elapsed: row.completedMs,
      closure: row.closure,
    })
    for (const [k, r] of Object.entries(q.regions)) {
      const key = spec.id + '.' + k
      if (['tower.bridge', 'basin.shoulder', 'detail.left'].includes(key))
        score[spec.shot ? 'desert' : 'structure'].push({
          key,
          A: r.indirect.base,
          B: r.hybrid.indirect.base,
          V: r.indirect.next,
          noise: r.indirect.noise,
          signal: r.indirect.signal,
        })
      for (const channel of ['indirect', 'total']) {
        const { noise, next, base } = r[channel]
        const b = r.hybrid[channel].base
        assert.equal(next, r.hybrid[channel].next)
        const fails = ['A', 'B'].filter(
          (role) => next > Math.max(role === 'A' ? base : b, noise) + 1e-12,
        )
        if (fails.length) guards.push({ key, channel, fails, A: base, B: b, V: next, noise })
      }
    }
  }
  const criteria = Object.entries(score).map(([scene, rows]) => {
    if (rows.length !== (scene === 'structure' ? 1 : 2)) return { scene, unknown: true }
    const [A, B, V] = ['A', 'B', 'V'].map((tag) => median(rows.map((r) => r[tag])))
    const signal = rows.some((r) => r.signal > 0 && r.A > r.noise)
    return {
      scene,
      A,
      B,
      V,
      relativeToA: signal && A > 0 ? 1 - V / A : null,
      relativeToB: B > 0 ? 1 - V / B : null,
      roiPass: signal ? V <= 0.8 * A + 1e-12 : null,
      protection: !guards.some((g) => g.key.startsWith('tower') === (scene === 'structure')),
    }
  })
  return {
    api,
    views,
    score,
    criteria,
    guards,
    verdict: views.length === 5 ? read(join(base, 'summary.json')).byScene : null,
  }
}

export function display(dir) {
  const rows = run(dir, '.json.gz')
  return rows.map((r) => {
    const { steps, api, id, host, errors, visual = [], edit, undo, photo } = r
    if (errors.length || !visual.length) return { api, id, host, errors }
    const x = steps[1]
    assert.equal(x.action, 'still')
    const active = visual.filter((row) => row[2] === 'virtual' && row[8] != null && row[1] <= x.time)
    const first = active.find((row) => row[6] > 0)
    const image = photo ? readFileSync(join(dir, photo.name)) : null
    if (image) {
      assert.equal(hash(image), photo.sha256)
      assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], r.size)
    }
    return {
      api,
      id,
      host,
      errors,
      steps: steps.length,
      closed: r.closed,
      first: x.startup.first,
      selected: x.startup.selected,
      steadyFromSelection: x.time - x.startup.selected,
      submissions: active.length,
      firstBound: first?.[1] ?? null,
      bound: x.stats.support,
      editP95: edit?.ms.p95 ?? null,
      undoP95: undo?.ms.p95 ?? null,
      actualDisplay: null,
      photo,
    }
  })
}

function totals(items, host, api, policy, id) {
  const set = items.filter(
    (r) => r.host === host && r.api === api && r.requested === policy && r.view === id,
  )
  if (!set.length) return
  const valid = set.filter((r) => r.valid)
  const phases = valid.flatMap((r) => r.phases)
  const timers = phases.filter((p) => p.main?.n)
  const updates = phases.filter((p) => p.update?.n)
  return {
    host,
    api,
    policy,
    id,
    sessions: set.length,
    complete: valid.length,
    validRows: valid.reduce((n, r) => n + r.rows, 0),
    partialRows: set.filter((r) => !r.valid).reduce((n, r) => n + r.rows, 0),
    unselected: valid.filter((r) => r.strict !== 'verified').length,
    completedPhases: phases.length,
    ratePassed: phases.filter((p) => p.fps >= 60).length,
    cadencePassed: phases.filter((p) => p.completion).length,
    fps: dist(phases.map((p) => p.fps)),
    p95Ms: dist(phases.map((p) => p.p95Ms)),
    actualPresentation: null,
    mainP95: dist(timers.map((p) => p.main.p95)),
    timedFrames: timers.reduce((a, p) => a + p.main.n, 0),
    updateP95: dist(updates.map((p) => p.update.p95)),
    timedUpdateFrames: updates.reduce((a, p) => a + p.update.n, 0),
    startup: dist(valid.map((v) => v.first.doneMs)),
    selection: dist(valid.map((v) => v.events.selected.first?.[1])),
    initialBound: dist(valid.map((v) => v.events.bound.first?.[1])),
    admitted: phases.reduce((a, p) => a + p.effective, 0),
    published: dist(valid.map((v) => v.phases.at(-1).publishedTotal)),
    bound: phases.reduce((a, p) => a + p.bound, 0),
    recordedBytes: dist(phases.map((p) => p.virtualPeak)),
    resourceBytes: dist(phases.map((p) => p.allocated)),
    reasons: phases.reduce((a, p) => {
      for (const [k, n] of Object.entries(p.budget)) a[k] = (a[k] ?? 0) + n
      return a
    }, {}),
  }
}
function main(label) {
  const root = import.meta.dirname
  const items = run(path('timing', label), '.json')
  const displays = display(path('product', label))
  const q = ['webgpu', 'webgl2'].map((api) => quality(root, label, api))
  const rows = []
  for (const host of ['standalone', 'editor'])
    for (const api of ['webgpu', 'webgl2'])
      for (const { id } of fixture.views)
        for (const role of ['A', 'B', 'V']) {
          const group = totals(items, host, api, role, id)
          if (group) rows.push(group)
        }
  const keys = items.map((x) => [x.host, x.api, x.requested, x.view, x.trial].join('/'))
  assert.equal(new Set(keys).size, keys.length)
  const report = {
    label,
    sessions: items.length,
    validated: items.filter((r) => r.valid).length,
    failures: items.filter((r) => !r.valid).map(({ file, errors, rows }) => ({ file, errors, rows })),
    quality: q,
    display: displays,
    timing: rows,
  }
  const dir = path('reports')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, label + '.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(
    label,
    items.length,
    report.validated,
    displays.length,
    'UI errors',
    displays.filter((s) => s.errors.length).length,
  )
  console.log(q.map((r) => [r.api, r.guards.length, r.criteria.map((c) => c.relativeToA)]))
}
for (const label of process.argv.slice(2)) main(label)
