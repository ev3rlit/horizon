// Observe existing WebGL calls only. No added gl.flush, poll, wait, readPixels or timer extension.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { dist } from './ledger.mjs'
import { hash } from '../03/collect.mjs'

export async function instrumentFences(page) {
  await page.addInitScript(() => {
    if (!globalThis.WebGL2RenderingContext) return
    const gl = WebGL2RenderingContext.prototype
    const place = gl.fenceSync,
      status = gl.getSyncParameter
    const log = (window.__diagnosticFences = {
      asyncTask: typeof globalThis.scheduler?.postTask === 'function',
      trace: [],
    })
    const pending = new WeakMap()
    gl.fenceSync = function (...args) {
      const value = place.apply(this, args)
      if (value) {
        const q = { from: performance.now(), checks: [], done: null }
        pending.set(value, q)
        log.trace.push(q)
      }
      return value
    }
    gl.getSyncParameter = function (...args) {
      const flag = status.apply(this, args)
      const row = pending.get(args[0])
      if (row && args[1] === this.SYNC_STATUS) {
        const t = performance.now()
        row.checks.push(t)
        if (flag === this.SIGNALED) {
          row.done = t
          pending.delete(args[0])
        }
      }
      return flag
    }
  })
}
export function fenceLedger(raw, trace) {
  const records = []
  // A placement strictly between input and submit is associated with that
  // submission. Extra readback fences are listed; never assume a single fence.
  let from = 0
  for (const r of raw.rows) {
    const s = r.stats
    while (from < trace.length && trace[from].from < r.input) from++
    const start = from
    while (from < trace.length && trace[from].from <= r.submit) from++
    const entries = trace.slice(start, from)
    if (!s.virtual?.selection || !entries.length) continue
    const q = entries[0]
    if (q.done == null) continue
    assert(q.checks.at(-1) === q.done && q.done >= q.from)
    const first = q.checks[0] - q.from,
      late = q.done - q.from,
      last = q.checks.length > 1 ? q.checks.at(-2) - q.from : 0
    records.push({
      phase: r.segment,
      kind: s.admitted ? 'admitted' : s.budget?.reason,
      sequence: s.submitted,
      concurrent: r.pending,
      placed: entries.length,
      msAfter: q.from - r.input,
      first,
      late,
      last,
      lastGap: late - last,
      checks: q.checks.length,
      interPoll: q.checks.slice(1).map((n, i) => n - q.checks[i]),
      upperAbove: late >= 14,
      lowerAbove: last >= 14,
      uncertain: last < 14 && late >= 14,
      previous: s.budget?.mainMs ?? null,
    })
  }
  return Object.fromEntries(
    ['all', 'cold', 'revisit', 'edit', 'undo'].map((phase) => {
      const a = records.filter((r) => phase === 'all' || phase === r.phase)
      const samples = (k) => dist(a.map((r) => r[k]))
      return [
        phase,
        {
          n: a.length,
          placed: samples('placed'),
          checks: samples('checks'),
          queued: samples('concurrent'),
          first: samples('first'),
          gap: samples('lastGap'),
          lastNegative: samples('last'),
          observed: samples('late'),
          under14: a.filter((r) => !r.upperAbove).length,
          over14: a.filter((r) => r.lowerAbove).length,
          crosses14: a.filter((r) => r.uncertain).length,
          admit: a.filter((r) => r.kind === 'admitted').length,
          budget: samples('previous'),
          spacing: dist(a.flatMap((r) => r.interPoll)),
          earlySpacing: dist(a.flatMap((r) => r.interPoll.slice(0, 3))),
          lateSpacing: dist(a.flatMap((r) => r.interPoll.slice(4))),
        },
      ]
    }),
  )
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dest = join(import.meta.dirname, 'reports')
  mkdirSync(dest, { recursive: true })
  for (const label of process.argv.slice(2)) {
    const path = join(import.meta.dirname, 'raw', label)
    const rows = []
    for (const file of readdirSync(path)
      .filter((s) => s.endsWith('.json.gz'))
      .sort()) {
      const bytes = readFileSync(join(path, file))
      const x = JSON.parse(gunzipSync(bytes))
      const info = {
        file,
        sha256: hash(bytes),
        view: x.view,
        trial: x.trial,
        errors: x.errors,
        bundle: x.build,
        api: x.api,
        adapter: x.adapter,
        asyncTask: x.fences?.asyncTask,
        summary: x.fences && x.raw?.rows ? fenceLedger(x.raw, x.fences.trace) : null,
      }
      rows.push(info)
      const v = info.summary?.all
      console.log(
        label,
        file,
        info.errors.length,
        v?.n,
        v?.admit,
        v?.under14,
        v?.over14,
        v?.crosses14,
        v?.gap.p50,
        v?.observed.p50,
      )
    }
    writeFileSync(join(dest, label + '-fences.json'), JSON.stringify(rows, null, 2) + '\n')
  }
}
