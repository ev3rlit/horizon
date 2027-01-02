/** Reproduce 04A/04B ratios from holdouts only. A partial set cannot pass. */
import assert from 'node:assert/strict'
import { archive, checkGroup, passes, sizes } from './archive'
import { median, repetitions } from './measure'
import { sha } from '../radiance-continuous-ledger'

type Method = 'patch' | 'replace' | 'auto'
type Row = {
  action: 'off' | 'on'
  method: Method
  selected: 'patch' | 'replace'
  editMs: number
  copyMs: number
  queryMs: number
  totalMs: number
  active: number
  value: number
  reused: number
  incoming: number
  pageCount: number
  peak: number
  field: { allocated: number; retained: number; inspected: number }
  work: {
    changed: number
    evaluated: number
    visited: number
    writtenBytes: number
    stagedBytes: number
  }
}
type Edit = {
  affected: number
  preflight: { blocked: boolean }
  runs: Row[]
  training: Row[]
  reuse: number[]
  diagnostic: { action: string; changed: number; fieldOnlyMs: number }[]
  samples: {
    profile: string
    sample: { profile: string; affected: number; count: number; patchMs: number; replaceMs: number }
  }[]
}
type Ledger = {
  paired?: boolean
  staging?: number
  trial: number
  session: string
  inputHash: string
  tool: string
  sources: string
  version: string
  cpu: string
  count: number
  treeBytes: number
  input: { levels: number[]; counts: number[]; seed: number }
  cases: Edit[]
  final: { maxRSSKiB: number }
}
const [root, output, subset] = process.argv.slice(2)
const counts = subset ? subset.split(',').map(Number) : sizes
assert(counts.length && counts.every((n) => sizes.includes(n)))
const name = (n: number, i: number) => 'edits-' + n + '-' + i + '.json'
const store = archive(
  root,
  counts.flatMap((n) => passes.map((i) => name(n, i))),
)
const reports = counts.map((count) => {
  const series: Ledger[] = passes.map((i) => JSON.parse(store.get(name(count, i))))
  checkGroup(series)
  const expected = [0, 1, count / 100, count / 10, count / 2, count]
  for (const [i, r] of series.entries()) {
    assert.equal(r.trial, i + 1)
    assert.equal(r.count, count)
    assert.equal(r.input.seed, 703)
    assert.deepEqual(r.input.counts, expected)
    assert.deepEqual(
      r.cases.map((c) => c.affected).sort((a, b) => a - b),
      expected,
    )
    assert.equal(r.inputHash, sha(JSON.stringify(r.input)))
    for (const key of ['inputHash', 'cpu', 'version', 'sources', 'tool', 'paired', 'staging'] as const)
      assert.equal(r[key], series[0][key], key)
  }
  const levels = series[0].input.levels
  const flux = (n: number) =>
    Math.floor(n / levels.length) * levels.reduce((a, b) => a + b, 0) +
    levels.slice(0, n % levels.length).reduce((a, b) => a + b, 0)
  const cases = expected.flatMap((affected) =>
    (['off', 'on'] as const).map((action, index) => {
      const results = series.map((run) => {
        const e = run.cases.find((e) => e.affected === affected)!
        const sample = e.samples[index]?.sample
        const required = count >= 1000000 ? 1 : count === 110000 ? 15 : 9
        const scores = (method: Method) => {
          const rows = e.runs.filter((r) => r.method === method && r.action === action)
          const skip =
            (e.preflight.blocked && method !== 'replace') || (!affected && method === 'replace')
          if (skip) {
            assert.equal(rows.length, 0)
            return null
          }
          const calibration = e.training.filter((r) => {
            if (method !== 'auto') return r.method === method
            const { patchMs, replaceMs } = e.samples[Number(r.action === 'on')].sample
            return r.method === (patchMs <= replaceMs ? 'patch' : 'replace')
          })
          assert.equal(
            rows.length,
            run.paired ? repetitions(median(calibration.map((r) => r.totalMs))) : required,
          )
          for (const row of rows) {
            assert.equal(row.active, count - (index ? 0 : affected))
            assert.equal(row.value, flux(count) - (index ? 0 : flux(affected)))
            assert(
              [row.editMs, row.copyMs, row.queryMs, row.totalMs].every(
                (t) => Number.isFinite(t) && t >= 0,
              ),
            )
            assert(Math.abs(row.totalMs - row.editMs - row.copyMs - row.queryMs) < 1e-8)
            if (method === 'auto') {
              assert(sample)
              assert.equal(sample.profile, e.samples[index].profile)
              assert.equal(sample.count, count)
              assert.equal(sample.affected, affected)
              const training = (route: Method) =>
                median(
                  e.training
                    .filter((r) => r.action === action && r.method === route)
                    .map((r) => r.totalMs),
                )
              assert.equal(sample.patchMs, training('patch'))
              assert.equal(sample.replaceMs, training(affected ? 'replace' : 'patch'))
              assert.equal(row.selected, sample.replaceMs < sample.patchMs ? 'replace' : 'patch')
            } else assert.equal(row.selected, method)
            if (!affected) assert(row.incoming === 0 && row.work.visited === 0 && row.work.changed === 0)
            assert.equal(row.work.changed, row.selected === 'replace' ? count : affected)
          }
          return median(rows.map((r) => r.totalMs))
        }
        const patch = scores('patch'),
          replace = scores('replace'),
          auto = scores('auto')
        const best = patch === null ? null : Math.min(patch, replace ?? Infinity)
        const automatic = e.runs.filter((r) => r.action === action && r.method === 'auto')
        const selected = automatic[0]
        return {
          patch,
          replace,
          auto,
          ratio: auto !== null && best ? auto / best : null,
          selected: selected?.selected ?? null,
          fieldMs: e.diagnostic[index].fieldOnlyMs,
          revisitMs: median(e.reuse),
          incoming: selected?.incoming ?? null,
          hit: selected ? selected.reused / selected.pageCount : null,
          editMs: selected ? median(automatic.map((x) => x.editMs)) : null,
          copyMs: selected ? median(automatic.map((x) => x.copyMs)) : null,
          observedMs: selected ? median(automatic.map((x) => x.queryMs)) : null,
        }
      })
      const metric = (key: 'patch' | 'replace' | 'auto') => {
        const values = results.map((r) => r[key])
        return values.every((v): v is number => v !== null) ? median(values) : null
      }
      const patch = metric('patch'),
        replace = metric('replace'),
        auto = metric('auto')
      const best = patch === null ? null : Math.min(patch, replace ?? Infinity)
      const ratio = auto !== null && best ? auto / best : null
      return {
        affected,
        action,
        patch,
        replace,
        auto,
        ratio,
        met: ratio !== null ? ratio <= 1.1 : null,
        results,
      }
    }),
  )
  return {
    count,
    treeBytes: series[0].treeBytes,
    inputHash: series[0].inputHash,
    sources: series[0].sources,
    maxRSSKiB: series.map((s) => s.final.maxRSSKiB),
    cases,
  }
})
store.save(output)
console.log(JSON.stringify(reports, null, 2))
