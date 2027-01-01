/** Inspect V8 use outside the frame timing experiment. Every arm has the same
 * six checkpoints, inspector calls and 960 animation callbacks. */
import assert from 'node:assert/strict'
import { archive, apis, passes, checkGroup } from './archive'
import { median } from './measure'
import { pressure } from './context-limit'
type Sample = {
  cycle: number
  closed: boolean
  uploads: number
  usage: { usedSize: number; backingStorageSize: number }
  dom: { nodes: number; jsEventListeners: number }
  shallow: Record<string, number>
}
type Run = {
  api: string
  action: string
  session: string
  trial: number
  browser: string
  build: string
  samples: Sample[]
  warnings?: string[]
}
const [dir, out, subset] = process.argv.slice(2)
assert(subset === undefined || subset === 'webgl2-reopen')
const file = (api: string, action: string, trial: number) =>
  ['retention', api, trial, action].join('-') + '.json'
const cycles = [0, 1, 10, 20, 40, 80, 80]
const cases = subset
  ? [{ api: 'webgl2', action: 'reopen' }]
  : apis.flatMap((api) => ['idle', 'hold', 'reopen'].map((action) => ({ api, action })))
const raw = archive(
  dir,
  cases.flatMap(({ api, action }) => passes.map((n) => file(api, action, n))),
)
const versions = new Set<string>(),
  sessions = new Set<string>()
const groups = cases.map(({ api, action }) => {
  const rows: Run[] = passes.map((i) => JSON.parse(raw.get(file(api, action, i))))
  checkGroup(rows)
  const runs = rows.map((r, i) => {
    assert(
      r.build &&
        r.browser &&
        r.api === api &&
        r.action === action &&
        r.trial === i + 1 &&
        !sessions.has(r.session),
    )
    versions.add(r.build + '/' + r.browser)
    const warnings = r.warnings ?? []
    assert(warnings.every((text) => api === 'webgl2' && action === 'reopen' && pressure.test(text)))
    sessions.add(r.session)
    assert.deepEqual(
      r.samples.map((x) => x.cycle),
      cycles,
    )
    for (const [j, x] of r.samples.entries()) {
      assert.equal(x.closed, j === 6)
      assert(Object.values(x.shallow).every((n) => Number.isSafeInteger(n) && n >= 0))
      assert(x.shallow.code > 0)
      const opens =
        action === 'idle' || !j || x.closed
          ? 0
          : action === 'hold'
            ? Number(j === 1)
            : x.cycle - cycles[j - 1]
      assert.equal(x.uploads, 526776 * opens)
    }
    function change(from: number, to: number) {
      const a = r.samples[from],
        b = r.samples[to]
      return {
        heap: b.usage.usedSize - a.usage.usedSize,
        backing: b.usage.backingStorageSize - a.usage.backingStorageSize,
        code: b.shallow.code - a.shallow.code,
        nodes: b.dom.nodes - a.dom.nodes,
        listeners: b.dom.jsEventListeners - a.dom.jsEventListeners,
      }
    }
    return {
      trial: i + 1,
      pressureFailures: warnings.length,
      first: change(0, 1),
      early: change(1, 2),
      warm: change(2, 4),
      last: change(4, 5),
      disposed: change(5, 6),
      all: change(0, 6),
    }
  })
  const compare = (key: 'first' | 'early' | 'warm' | 'last' | 'disposed' | 'all') =>
    Object.fromEntries(
      (['heap', 'backing', 'code', 'nodes', 'listeners'] as const).map((k) => [
        k,
        median(runs.map((x) => x[key][k])),
      ]),
    )
  return {
    api,
    action,
    health: runs.some((r) => r.pressureFailures) ? 'context.exhausted' : 'no-warning',
    first: compare('first'),
    early: compare('early'),
    warm: compare('warm'),
    last: compare('last'),
    disposed: compare('disposed'),
    all: compare('all'),
    runs,
  }
})
assert.equal(versions.size, 1)
raw.save(out)
console.log(JSON.stringify(groups, null, 2))
