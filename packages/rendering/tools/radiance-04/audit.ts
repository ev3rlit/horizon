/** Compare holdouts after each validated change. The replay scripts validate
 * the raw ledgers first. Keep failed or unknown cells visible in every cohort. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pressure } from './context-limit'

const suffix = process.argv[2] ?? ''
assert(!suffix || /^-[a-z0-9]+$/.test(suffix))
function input<T>(name: string, id = suffix): T {
  return JSON.parse(readFileSync('docs/features/virtualized-radiance/04/' + name + id + '.json', 'utf8'))
}
type Measurements = {
  patch: number | null
  replace: number | null
  auto: number | null
  ratio: number | null
}
type Trial = Measurements & { selected: string | null }
type Change = Measurements & { affected: number; action: string; met: boolean | null; results: Trial[] }
type Population = {
  count: number
  treeBytes: number
  inputHash: string
  sources: string
  cases: Change[]
}
type Summary = {
  timing: { full: number; tree: number }
  initial: number
  expected: number
  error: number
  bound: number
  evaluated: number
  skipped: number
  ranges: number
  visited: number
}
type Fixed = {
  kind: string
  medians: { full: { warmMs: number }; tree: { warmMs: number }; auto: { warmMs: number } }
  runs: Summary[]
  plannerMs: number
  warmRatio: number
  meetsCPU: boolean
}
type Quality = {
  input: string
  data: {
    trial: number
    cpu: { count: number; hits: Record<string, number> }
    gpu: { count: number; hits: Record<string, number> }
    devices: { api: string; frame: string; regionMax: number; centre: number; temporal: object }[]
  }[]
}
type Live = {
  sessions: number
  observations: number
  meeting: number
  cycles: { met: boolean | null; coldMet: boolean | null; savesWithTraining: boolean | null }[]
  reports: {
    api: string
    host: string
    course: string
    kind: string
    ratio: number | null
    met: boolean | null
  }[]
}
type Frames = {
  groups: {
    api: string
    kind: string
    host: string
    cpu95: number
    gpu95: number | null
    frames: number[]
    missing: number
    firstUpload: number[]
    restUpload: number[]
    display: string
  }[]
}
const signatures = new Set<string>()
function edits(name: string) {
  const reference = input<Population[]>(name, '')
  const cohorts = input<Population[]>(name)
  const cases = cohorts.flatMap((current, k) => {
    const base = reference[k]
    for (const key of ['count', 'treeBytes', 'inputHash'] as const) assert.equal(current[key], base[key])
    signatures.add(current.sources)
    return current.cases.map((v, j) => {
      const ref = base.cases[j]
      assert.equal(v.affected, ref.affected)
      assert.equal(v.action, ref.action)
      assert.equal(v.results.length, 3)
      const trials = v.results.filter(
        (x): x is Trial & { ratio: number; patch: number; auto: number } => x.ratio !== null,
      )
      const swapped = trials.filter((x) => x.selected === 'replace').length
      const mismatched = trials.filter(
        (x) =>
          x.replace !== null && (x.selected === 'replace' ? x.patch < x.replace : x.patch > x.replace),
      )
      const valid = trials.length === 3
      assert.equal(v.met, valid ? v.ratio! <= 1.1 : null)
      const ratios = trials.map((x) => x.ratio)
      const best = valid ? Math.min(v.patch!, v.replace ?? Infinity) : null
      const amp = valid ? Math.max(...ratios) - Math.min(...ratios) : null
      return {
        count: base.count,
        affected: v.affected,
        action: v.action,
        ratio: v.ratio,
        met: v.met,
        referenceRatio: ref.ratio,
        replacements: swapped,
        moreExpensive: mismatched.length,
        over: ratios.filter((x) => x > 1.1).length,
        gapUs: best !== null ? (v.auto! - best) * 1000 : null,
        variation: amp,
        withinSpread: valid ? Math.min(...ratios) <= 1.1 && Math.max(...ratios) > 1.1 : null,
      }
    })
  })
  assert.equal(cases.length, 72)
  const missed = cases.filter((x) => x.met === false)
  return {
    met: cases.filter((x) => x.met).length,
    missing: cases.filter((x) => x.met === null).length,
    missed: missed.length,
    repeated: missed.filter((x) => x.over === 3).length,
    mistakes: missed.filter((x) => x.moreExpensive > 0).length,
    cases,
  }
}
const paired = edits('paired'),
  interleaved = edits('edits')
const baseline = input<Fixed[]>('static', '')
const stationary = input<Fixed[]>('static').map((x, i) => {
  const original = baseline[i]
  assert.equal(x.kind, original.kind)
  for (const [j, y] of x.runs.entries()) {
    for (const k of ['expected', 'error', 'bound', 'evaluated', 'skipped', 'ranges', 'visited'] as const)
      assert.deepEqual(y[k], original.runs[j][k])
  }
  return {
    kind: x.kind,
    evaluated: x.runs[0].evaluated,
    skipped: x.runs[0].skipped,
    full: x.medians.full.warmMs,
    tree: x.medians.tree.warmMs,
    auto: x.medians.auto.warmMs,
    ratio: x.warmRatio,
    referenceRatio: original.warmRatio,
    met: x.meetsCPU,
  }
})
const q = input<Quality>('quality'),
  a = input<Quality>('quality', '')
assert.equal(q.input, a.input)
for (const [i, current] of q.data.entries()) {
  const before = a.data[i]
  for (const key of ['cpu', 'gpu'] as const) {
    assert(current[key].count >= before[key].count)
    for (const [label, n] of Object.entries(before[key].hits)) assert(current[key].hits[label] >= n)
  }
  assert.deepEqual(current.devices, before.devices)
}
const display = ['continuous', 'hosts'].map((name) => {
  const rows = input<Frames>(name).groups,
    original = input<Frames>(name, '').groups
  assert.equal(rows.length, original.length)
  for (const [j, r] of rows.entries()) {
    for (const k of ['api', 'host', 'kind', 'firstUpload', 'restUpload', 'display'] as const)
      assert.deepEqual(r[k], original[j][k])
    assert.equal(r.display, 'display.unknown')
  }
  return {
    name,
    submissions: rows.reduce((n, r) => n + r.frames.reduce((a, b) => a + b, 0), 0),
    timersMissing: rows.reduce((n, r) => n + r.missing, 0),
    timing: rows.map(({ api, host, kind, gpu95, cpu95 }) => ({ api, host, kind, gpu95, cpu95 })),
  }
})
const live = input<Live>('live')
const generation = input<{ inputHash: string; sources: string; overwritten: number }>('generation')
assert.equal(generation.inputHash, input<typeof generation>('generation', '').inputHash)
signatures.add(generation.sources)
const choice = suffix
  ? input<{ sources: string; reports: { ratio: number; met: boolean; times: { ratio: number }[] }[] }>(
      'choice',
    )
  : undefined
if (choice) {
  signatures.add(choice.sources)
  assert.equal(choice.reports.length, 8)
  for (const x of choice.reports) {
    assert.equal(x.times.length, 3)
    assert.equal(x.met, x.ratio <= 1.1)
  }
}
assert.equal(signatures.size, 1)
const maxError = Math.max(...q.data.flatMap((x) => x.devices.map((g) => g.regionMax)))
const owners =
  input<{ policy: string; rows: { green: boolean; warnings: number; met: boolean }[] }[]>('owners')
assert.deepEqual(
  owners.map((o) => o.policy),
  ['discard', 'pinned', 'borrowed'],
)
const contexts = owners.map(({ policy, rows }) => {
  assert.equal(rows.length, 3)
  return {
    policy,
    warnings: rows.reduce((n, x) => n + x.warnings, 0),
    peersLost: rows.filter((x) => !x.green).length,
    met: rows.filter((x) => x.met).length,
  }
})
const retention = input<{ runs: { pressureFailures: number }[] }[]>('retention').flatMap((r) => r.runs)
assert.equal(retention.length, 18)
const failed = input<{ exitCode: number; warningCount: number; stderr: string }>('retention-failure', '')
assert.equal(failed.exitCode, 1)
assert.equal(failed.warningCount, 3)
assert.equal(
  failed.stderr.split('\n').filter((x) => pressure.test(x.replace(/^Error: /, ''))).length,
  failed.warningCount,
)
const resource = {
  contexts,
  reopenedWarnings: retention.reduce((n, r) => n + r.pressureFailures, 0),
  separateFailedStarts: suffix ? 0 : 1,
  separateWarnings: suffix ? 0 : failed.warningCount,
}
console.log(
  JSON.stringify(
    {
      sources: generation.sources,
      overwritten: generation.overwritten,
      tests: { cpu: q.data.map((x) => x.cpu.count), gpu: q.data.map((x) => x.gpu.count) },
      maxRegionError: maxError,
      resource,
      ...(choice && {
        choice: {
          met: choice.reports.filter((x) => x.met).length,
          total: choice.reports.length,
          worst: Math.max(...choice.reports.map((x) => x.ratio)),
          worstTrial: Math.max(...choice.reports.flatMap((x) => x.times.map((t) => t.ratio))),
        },
      }),
      display,
      stationary,
      moving: {
        sessions: live.sessions,
        observations: live.observations,
        meeting: live.meeting,
        periods: live.cycles.length,
        warm: live.cycles.filter((c) => c.met).length,
        cold: live.cycles.filter((c) => c.coldMet).length,
        aheadIncludingTraining: live.cycles.filter((c) => c.savesWithTraining).length,
        periodsUnjudged: live.cycles.filter((c) => c.met === null).length,
        missed: live.reports.filter((x) => x.met === false),
      },
      paired,
      interleaved,
    },
    null,
    2,
  ),
)
