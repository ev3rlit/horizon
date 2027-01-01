/** Account for a publication from input projection through the first directional
 * answer. Training and host/GPU intervals are reported independently. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { median } from './measure'
import { courses } from './foreground'
import { apis, checkGroup } from './archive'

type Timing = { n: number; p50: number; p95: number; p99: number; max: number; replacements: number }
type Run = {
  trial: number
  session: string
  fixture: string
  commands: string
  observed: string
  movement: string
  inputHash: string
  browser: string
  fixed: string | null
  normal: Timing
  off: Timing | null
  on: Timing | null
  peak: number
  worst: number
  training: number
  build: number
  workMs: number
  host95: number
  gpu95: number | null
  missing: number
  display: string
}
type SetOfRuns = { api: string; host: string; course: string; runs: Run[] }
const suffix = process.argv[2] ?? ''
assert(!suffix || /^-[a-z0-9]+$/.test(suffix))
const read = (tag: string): SetOfRuns[] =>
  JSON.parse(readFileSync('docs/features/virtualized-radiance/04/foreground' + tag + '.json', 'utf8'))
const original = read(''),
  patch = suffix ? read(suffix + '-patch') : original,
  replace = read(suffix + '-replace'),
  auto = suffix ? read(suffix) : null
const collections = auto ? [patch, replace, auto] : [patch, replace]
const sessionIds = new Set<string>()
const versions = new Set<string>()
for (const group of collections) {
  assert.equal(group.length, 16)
  for (const set of group) {
    checkGroup(set.runs)
    for (const run of set.runs) {
      assert(!sessionIds.has(run.session))
      sessionIds.add(run.session)
      versions.add(run.browser + '/' + run.fixture + (suffix ? '/' + run.movement : ''))
      assert.equal(run.display, 'display.unknown')
    }
  }
}
assert.equal(versions.size, 1)
type Kind = 'normal' | 'off' | 'on'
// Cold users can select a known, fixed route without paying for a profile.
// Charge all calibration to the selector and include the first observation,
// page copies and every tail event. Do not multiply p50 by a frame count.
function cycle(runs: Run[]) {
  const warm = runs.map((row) => row.build + row.workMs)
  const cold = runs.map((row, i) => warm[i] + row.training)
  return { warm: median(warm), cold: median(cold), withoutProfileMs: warm, withProfileMs: cold }
}
const cycles = patch.map(({ api, host, course, runs }, i) => {
  const a = cycle(runs),
    b = cycle(replace[i].runs),
    current = auto ? cycle(auto[i].runs) : null
  for (const group of collections)
    assert.deepEqual([group[i].api, group[i].host, group[i].course], [api, host, course])
  const best = Math.min(a.warm, b.warm)
  const ratio = current ? current.warm / best : null
  const fromCold = current ? current.cold / best : null
  return {
    api,
    host,
    course,
    patch: a,
    replace: b,
    auto: current,
    best,
    ratio,
    fromCold,
    met: ratio !== null ? ratio <= 1.1 : null,
    coldMet: fromCold !== null ? fromCold <= 1.1 : null,
    savesWithTraining: fromCold !== null ? fromCold < 1 : null,
  }
})
const reports = apis.flatMap((api) =>
  ['editor', 'standalone'].flatMap((host) =>
    courses.flatMap((course) => {
      function find(items: SetOfRuns[]) {
        const row = items.find((x) => x.api === api && x.host === host && x.course === course)
        assert(row)
        return row.runs.toSorted((a, b) => a.trial - b.trial)
      }
      const reference = find(original)
      const dense = find(replace),
        sparse = find(patch),
        selector = auto ? find(auto) : null
      const parts: Kind[] =
        course === 'blackout' || course === 'district' ? ['normal', 'off', 'on'] : ['normal']
      for (const [j, values] of [sparse, dense, ...(selector ? [selector] : [])].entries()) {
        for (const [i, x] of values.entries()) {
          for (const k of ['trial', 'commands', 'inputHash', 'browser', 'fixture', 'observed'] as const)
            assert.equal(x[k], reference[i][k])
          assert.equal(x.fixed, j === 1 ? 'replace' : j === 0 && suffix ? 'patch' : null)
          for (const kind of parts) {
            const t = x[kind]!
            assert.equal(t.n, kind === 'normal' ? (parts.length === 1 ? 719 : 679) : 20)
            if (j !== 2) assert.equal(t.replacements, j === 1 ? t.n : 0)
          }
        }
      }
      return parts.map((kind) => {
        function stats(items: Run[]) {
          const measured = items.map((r) => r[kind]!)
          const typical = (key: 'p50' | 'p95' | 'p99') => median(measured.map((x) => x[key]))
          return {
            ms: typical('p50'),
            p95: typical('p95'),
            p99: typical('p99'),
            range: measured.map((x) => x.p50),
            training: median(items.map((x) => x.training)),
            build: median(items.map((x) => x.build)),
            replacements: measured.reduce((sum, x) => sum + x.replacements, 0),
            total: measured.reduce((sum, x) => sum + x.n, 0),
            host95: median(items.map((x) => x.host95)),
            gpu95: items.some((x) => x.gpu95 === null) ? null : median(items.map((x) => x.gpu95!)),
            missing: items.reduce((n, x) => n + x.missing, 0),
            peak: Math.max(...items.map((r) => r.peak)),
            maxError: Math.max(...items.map((x) => x.worst)),
          }
        }
        const a = stats(sparse),
          b = stats(dense),
          current = selector && stats(selector)
        const best = Math.min(a.ms, b.ms),
          ratio = current ? current.ms / best : null
        const comparison = (current ?? a).ms / stats(reference).ms
        return {
          api,
          host,
          course,
          kind,
          patch: a,
          replace: b,
          auto: current,
          best,
          ratio,
          met: ratio !== null ? ratio <= 1.1 : null,
          vsOriginal: comparison,
        }
      })
    }),
  ),
)
assert.equal(reports.length, 32)
console.log(
  JSON.stringify(
    {
      sessions: sessionIds.size,
      observations: sessionIds.size * 720,
      meeting: reports.filter((x) => x.met).length,
      missing: reports.filter((x) => x.met === null).length,
      cycles,
      reports,
    },
    null,
    2,
  ),
)
