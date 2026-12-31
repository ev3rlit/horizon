import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dist } from './ledger.mjs'
import { fixture, policies } from '../03/collect.mjs'
const read = (f) => JSON.parse(readFileSync(f))
const total = (rows, fn) => rows.reduce((sum, row) => sum + (fn(row) ?? 0), 0)
const hits = (rows, fn) => rows.filter(fn).length
function build(label) {
  const base = join(import.meta.dirname, 'timing', label)
  const original = label === 'A01-A01'
  const rows = original
    ? read(join(base, 'runs.json')).map((x) => ({
        ...x,
        view: x.id,
        requested: 'A01',
        rows: x.received,
        phases: x.phases.map((p) => ({
          name: p.segment,
          fps: p.completed.fps,
          p95Ms: p.completed.p95,
          ties: p.completed.ties,
          completion: p.throughput === 'pass' && !p.completed.ties,
          main: p.main,
          allocated: p.allocated,
        })),
      }))
    : readdirSync(base)
        .filter((f) => f.startsWith('standalone-') && f.endsWith('.json'))
        .map((f) => read(join(base, f)))
  const reports = []
  for (const api of ['webgpu', 'webgl2'])
    for (const variant of original ? ['A01'] : ['A', 'B', 'V']) {
      const batch = rows.filter((r) => r.api === api && r.requested === variant)
      const trials = new Set(batch.map((x) => x.view + '-' + x.trial))
      assert.equal(trials.size, batch.length)
      const missing = fixture.views
        .flatMap((v) => [1, 2, 3].map((i) => v.id + '-' + i))
        .filter((k) => !trials.has(k))
      const accepted = batch.filter((r) => r.valid)
      const phases = accepted.flatMap((x) => x.phases)
      const native = phases.filter(
        (x) => original || (x.used[policies[variant]] === 720 && !x.timingPending),
      )
      const validated = accepted.filter(
        (x) =>
          original ||
          (x.strict === 'verified' && x.phases.every((p) => p.used[policies[variant]] === 720)),
      )
      const progress = (phases) => ({
        n: phases.length,
        rate60: hits(phases, (p) => p.fps >= 60),
        p95Within: hits(phases, (p) => p.p95Ms <= 1000 / 60),
        both: hits(phases, (p) => p.fps >= 60 && p.p95Ms <= 1000 / 60),
        tied: hits(phases, (p) => p.ties > 0),
        untiedComplete: hits(phases, (p) => p.completion === true),
        fps: dist(phases.map((p) => p.fps)),
        intervalP95: dist(phases.map((p) => p.p95Ms)),
        presented: null,
        realMain: dist(phases.map((p) => p.main?.p95)),
        realUpdate: dist(phases.map((p) => p.update?.p95)),
        mainKnown: total(phases, (p) => p.main?.n),
        updateKnown: total(phases, (p) => p.update?.n),
        mainBudget: hits(phases, (p) => p.mainStatus === true),
        refreshBudget: hits(phases, (p) => p.updateStatus === true),
        mainUnknown: hits(phases, (p) => p.mainStatus == null || p.mainStatus === 'unknown'),
        updateUnknown: hits(phases, (p) => p.updateStatus == null || p.updateStatus === 'unknown'),
        admitted: total(phases, (p) => p.effective),
        bound: total(phases, (p) => p.bound),
        rightsPending: total(phases, (p) => p.timingPending),
        direct: total(phases, (p) => p.used?.direct),
        resources: dist(phases.map((p) => p.allocated)),
        reserved: dist(phases.map((p) => p.virtualPeak)),
      })
      const detail = (valid) => {
        const samples = valid.flatMap((x) => x.phases)
        const bySegment = Object.fromEntries(
          fixture.segments.map((name) => [name, progress(samples.filter((x) => x.name === name))]),
        )
        return {
          n: valid.length,
          fromOpen: dist(valid.map((x) => x.first?.doneMs)),
          selection: dist(valid.map((x) => x.events?.selected.first?.[1])),
          toFirstUse: dist(valid.map((x) => x.events?.bound.first?.[1])),
          publications: dist(valid.map((x) => x.phases.at(-1)?.publishedTotal)),
          all: progress(samples),
          segments: bySegment,
        }
      }
      const item = {
        label,
        api,
        variant,
        sessions: batch.length,
        valid: accepted.length,
        completePolicy: validated.length,
        missing,
        invalid: batch
          .filter((x) => !x.valid)
          .map((r) => ({ file: r.file, received: r.rows, errors: r.errors })),
        first: dist(accepted.map((x) => x.first.doneMs)),
        all: progress(phases),
        active: progress(native),
        views: Object.fromEntries(
          fixture.views.map(({ id }) => [id, detail(accepted.filter((x) => x.view === id))]),
        ),
      }
      reports.push(item)
      console.log(
        label,
        api,
        variant,
        item.valid + '/' + batch.length,
        item.completePolicy,
        native.length,
        item.all.fps.p50?.toFixed(2),
        item.all.rate60,
        item.all.both,
        item.all.untiedComplete,
        item.all.bound,
      )
    }
  if (!original) {
    for (const x of rows.filter((r) => r.valid)) {
      assert.equal(x.system.scale, 1)
      assert(x.system.power.includes('AC Power'))
      assert.match(x.adapter, /Apple M1 Max/)
      assert(x.chrome.startsWith('159.'))
      assert.equal(x.rows, 2880)
    }
  }
  writeFileSync(
    join(import.meta.dirname, 'reports', label + '-overview.json'),
    JSON.stringify(reports, null, 2) + '\n',
  )
}
for (const label of process.argv.slice(2)) build(label)
