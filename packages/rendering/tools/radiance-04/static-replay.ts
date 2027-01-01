/** Separate warm CPU service time from first-use costs for every representation. */
import assert from 'node:assert/strict'
import { archive, checkGroup, passes } from './archive'
import { sha } from '../radiance-continuous-ledger'
import { median } from './measure'

type Timing = { mode: string; ms: number }
type Cut = {
  value: number
  status: string
  skipped: number
  evaluated: number
  visited: number
  error: number
  ranges: { from: number; to: number }[]
  unit: string
}
type Scenario = {
  kind: string
  visibilityMs: number
  reference: Cut
  output: Cut
  expected: string
  runs: Timing[][]
  plans: number[]
  preparation: {
    responseMs: number
    angularBuildMs: number
    pagesMs: number
    initial: { value: { value: number; individual: number } }[]
    summarized: number[][]
  } | null
}
type Report = {
  session: string
  trial: number
  cpu: string
  version: string
  inputHash: string
  sources: string
  tool: string
  input: { conditions: string[]; count: number; seed: number }
  cases: Scenario[]
  sourceMs: number
  geometryMs: number
  fieldMs: number
  buildMs: number
}
const [root, out] = process.argv.slice(2)
const names = passes.map((n) => 'static-' + n + '.json')
const data = archive(root, names)
const cohort: Report[] = names.map((n) => JSON.parse(data.get(n)))
checkGroup(cohort)
const count = 131072
for (const c of cohort) {
  assert.equal(c.input.seed, 703)
  assert.equal(c.input.count, count)
  assert.equal(sha(JSON.stringify(c.input)), c.inputHash)
  for (const k of ['cpu', 'version', 'sources', 'inputHash', 'tool'] as const)
    assert.equal(c[k], cohort[0][k])
  assert.deepEqual(c.cases.map((q) => q.kind).sort(), ['alternating', 'clear', 'simple', 'turn', 'wall'])
}
const reports = cohort[0].input.conditions.map((kind) => {
  const runs = cohort.map((c) => {
    const r = c.cases.find((v) => v.kind === kind)!
    const q = r.output
    assert.equal(q.status, 'ready')
    assert.equal(r.reference.status, 'ready')
    assert.equal(r.reference.evaluated, count)
    assert.equal(q.skipped + q.evaluated, count)
    assert.equal(q.unit, kind === 'wall' ? 'W/m^2' : 'W/sr')
    assert.equal(q.unit, r.reference.unit)
    assert(q.error >= 0 && q.error <= (kind === 'wall' ? 0.005 : 0))
    const error = Math.abs(q.value - r.reference.value)
    assert(error <= q.error + 1e-9)
    assert.equal(
      q.ranges
        .toSorted((a, b) => a.from - b.from)
        .reduce((s, item, i, arr) => {
          assert(
            item.from >= 0 &&
              item.to <= count &&
              item.from < item.to &&
              (!i || arr[i - 1].to <= item.from),
          )
          return s + item.to - item.from
        }, 0),
      q.skipped,
    )
    const prepared = r.preparation
    if (prepared) {
      for (const item of prepared.initial) assert.equal(item.value.value, r.reference.value)
      assert.equal(
        prepared.initial[2].value.individual + prepared.summarized.reduce((s, [a, b]) => s + b - a, 0),
        count,
      )
    }
    const keys = prepared
      ? ['full', 'tree', 'auto', 'weighted', 'angular', 'pages']
      : ['full', 'tree', 'auto']
    assert.equal(r.runs.length, 18)
    const typical = Object.fromEntries(
      keys.map((key) => [
        key,
        median(
          r.runs.map((row) => {
            const sample = row.filter((x) => x.mode === key)
            assert.equal(sample.length, 1)
            assert(sample[0].ms >= 0)
            return sample[0].ms
          }),
        ),
      ]),
    )
    const setup = c.sourceMs + c.geometryMs + r.visibilityMs
    const tree = setup + c.buildMs
    const initial: Record<string, number> = { full: tree, tree, auto: tree }
    if (prepared) {
      initial.weighted = setup + prepared.responseMs
      initial.angular = initial.weighted + prepared.angularBuildMs
      initial.pages = initial.weighted + c.fieldMs + prepared.pagesMs
    }
    return {
      trial: c.trial,
      expected: r.expected,
      initial,
      typical,
      planner: median(r.plans),
      error,
      bound: q.error,
      evaluated: q.evaluated,
      skipped: q.skipped,
      ranges: q.ranges.length,
      visited: q.visited,
      angular: prepared?.initial[1].value.individual,
      pages: prepared?.initial[2].value.individual,
    }
  })
  const combine = (f: (r: (typeof runs)[number]) => number) => median(runs.map(f))
  const medians = Object.fromEntries(
    Object.keys(runs[0].typical).map((k) => [
      k,
      {
        warmMs: combine((r) => r.typical[k]),
        setupMs: combine((r) => r.initial[k]),
        withSetup18Ms: combine((r) => r.initial[k] + r.typical[k] * 18),
      },
    ]),
  )
  const warmRatio = medians.tree.warmMs / medians.full.warmMs
  return {
    kind,
    medians,
    runs,
    plannerMs: combine((r) => r.planner),
    warmRatio,
    meetsCPU: warmRatio <= 0.9 && runs.every((r) => r.evaluated < count),
  }
})
data.save(out)
console.log(JSON.stringify(reports, null, 2))
