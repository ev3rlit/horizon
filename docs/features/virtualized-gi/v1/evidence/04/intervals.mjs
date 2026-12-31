// On a tiled device concurrent timer intervals can overlap completely. Record that ambiguity,
// retain raw intervals for both gates, and never count an overlap as work available for free.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { unionLength } from '../../../../../../packages/rendering/src/device/shared/timing.ts'
import { dist } from './ledger.mjs'
import { hash } from '../03/collect.mjs'
const bg =
  /^(probes\.|lighting\.(filter|partial|reduce|publish|hitPartial|hitReduce|hitPublish|collectReceivers|readReceivers))/
function analyze(data) {
  const rows = data.raw?.rows ?? []
  const submitted = new Map(rows.map(({ stats: s }) => [s.epoch + '-' + s.submitted, s]))
  const jobs = new Map()
  const studied = rows.filter(
    ({ stats: s }) => s.pipeline === 'virtual' && s.demanded > 0 && s.virtual?.selection,
  )
  const timed = rows.reduce((a, { stats }) => {
    const t = stats.timing
    if (t?.gpu == null || t.deviceGeneration !== stats.epoch || t.submission == null) return a
    const k = t.deviceGeneration + '-' + t.submission
    if (a.has(k)) return a
    const s = submitted.get(k)
    if (!s || s.pipeline !== 'virtual' || !s.virtual?.selection) return a
    a.add(k)
    const passes = t.passes.filter((p) => Number.isFinite(p.milliseconds))
    const scene = passes.filter((p) => !bg.test(p.label))
    const tasks = passes.filter((p) => bg.test(p.label))
    if (!tasks.length) return a
    const display = scene.find((p) => p.label === 'present')
    const main = unionLength(scene),
      both = unionLength(passes),
      side = unionLength(tasks)
    const overlap = main + side - both
    assert(overlap >= -1e-8 && overlap <= side + 1e-8)
    const filters = tasks.filter((p) => /^lighting\.filter/.test(p.label))
    const same =
      display &&
      filters.length &&
      filters.every((p) => p.begin === display.begin && p.end === display.end)
    const full = side > 0 && Math.abs(both - main) < 1e-7
    const row = {
      submission: s.submitted,
      main,
      both,
      side,
      overlap,
      coveredByMain: full,
      filter: filters.length,
      sameAsPresent: !!same,
    }
    if (!jobs.size && display) row.ranges = [display, ...tasks].map((p) => [p.label, p.begin, p.end])
    jobs.set(k, row)
    return a
  }, new Set())
  const table = [...jobs.values()]
  const main = studied.map((r) => r.stats.budget?.mainMs).filter(Number.isFinite)
  const blocks = studied.filter((r) => r.stats.budget?.reason === 'estimate')
  return {
    api: data.api,
    id: data.view,
    trial: data.trial,
    errors: data.errors,
    rows: rows.length,
    selectedDemand: studied.length,
    mainObserved: dist(main),
    minimum: main.length ? Math.min(...main) : null,
    measuredByTimer: studied.filter((r) => r.stats.budget?.timer).length,
    delayedEstimates: blocks.length,
    price: dist(blocks.map((r) => r.stats.budget?.jobMs)),
    budget: dist(blocks.map((r) => r.stats.budget?.availableMs)),
    cpuEncode: dist(studied.map((r) => r.submit - r.ready)),
    outstanding: dist(studied.map((r) => r.done - r.submit)),
    timed: timed.size,
    background: table.length,
    coveredByMain: table.filter((x) => x.coveredByMain).length,
    filterFrames: table.filter((x) => x.filter > 0).length,
    exactFilterAndPresent: table.filter((x) => x.sameAsPresent).length,
    update: dist(table.map((x) => x.side)),
    overlap: dist(table.map((x) => x.overlap)),
    table,
  }
}
for (const label of process.argv.slice(2)) {
  const source = join(import.meta.dirname, 'raw', label)
  const out = join(import.meta.dirname, 'intervals', label)
  mkdirSync(out, { recursive: true })
  const summary = []
  for (const f of readdirSync(source)
    .filter((f) => f.includes('-V-') && f.endsWith('.json.gz'))
    .sort()) {
    const file = join(out, f.replace('.json.gz', '.json'))
    const buf = readFileSync(join(source, f))
    const row = existsSync(file)
      ? JSON.parse(readFileSync(file))
      : { source: f, sha256: hash(buf), ...analyze(JSON.parse(gunzipSync(buf))) }
    assert.equal(row.sha256, hash(buf))
    if (!existsSync(file)) writeFileSync(file, JSON.stringify(row, null, 2) + '\n', { flag: 'wx' })
    const { table, ...rest } = row
    summary.push(rest)
  }
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  for (const x of summary)
    console.log(
      label,
      x.api,
      x.id,
      x.trial,
      x.selectedDemand,
      x.delayedEstimates,
      x.minimum?.toFixed(2),
      x.coveredByMain + '/' + x.background,
      x.exactFilterAndPresent + '/' + x.filterFrames,
      x.update.p95?.toFixed(2),
    )
}
