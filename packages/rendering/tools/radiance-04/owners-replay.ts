/** A green sibling must survive closing unrelated viewers, including when
 * an outside owner still holds the old canvas. Never suppress exhaustion in
 * the verdict. A borrowed rendering surface must also remain usable. */
import assert from 'node:assert/strict'
import { archive, checkGroup, passes } from './archive'
import { pressure } from './context-limit'
import { median } from './measure'
const [root, out] = process.argv.slice(2)
type Row = {
  i: number
  values: number[]
  opened: number
  closeMs: number
  live: boolean
  lost: boolean
  detached: boolean
  siblingLost: boolean
  width: number
  height: number
}
type Run = {
  trial: number
  api: string
  session: string
  policy: string
  build: string
  browser: string
  origin: number
  warnings: string[]
  first: number[]
  final: number[] | null
  retained: number
  alive: number
  rows: Row[]
}
const policies = ['discard', 'pinned', 'borrowed']
const name = (trial: number, mode: string) => 'owner-' + trial + '-' + mode + '.json'
const store = archive(
  root,
  passes.flatMap((i) => policies.map((p) => name(i, p))),
)
const versions = new Set<string>(),
  sessions = new Set<string>(),
  times = new Set<number>()
const result = policies.map((policy) => {
  const runs: Run[] = passes.map((i) => JSON.parse(store.get(name(i, policy))))
  checkGroup(runs)
  const rows = runs.map((r, i) => {
    assert(r.trial === i + 1 && r.policy === policy && r.api === 'webgl2' && r.build && r.browser)
    assert(!sessions.has(r.session) && !times.has(r.origin))
    versions.add(r.browser + '/' + r.build)
    sessions.add(r.session)
    times.add(r.origin)
    assert.equal(r.retained, policy === 'pinned' ? 40 : 0)
    assert.equal(r.rows.length, 40)
    assert(r.warnings.every((text) => pressure.test(text)))
    assert.deepEqual(r.first, [0, 255, 0, 255])
    for (const [j, x] of r.rows.entries()) {
      assert.equal(x.i, j)
      assert(!x.live && x.opened >= 0 && x.closeMs >= 0 && x.width === 1920 && x.height === 1080)
      assert.equal(x.detached, policy !== 'borrowed')
      const [left, right, average, wall, mirror] = x.values
      assert.deepEqual([left, right, average, mirror], [10, 0, 5, 10])
      assert(Math.abs(wall - 3.7613734423) < 0.00005)
      if (policy === 'borrowed') assert(!x.lost)
    }
    const firstLost = r.rows.find((x) => x.siblingLost)?.i
    if (r.final) assert.deepEqual(r.final, r.first)
    const retired = r.rows.filter((x) => x.lost).length
    return {
      trial: r.trial,
      openMs: median(r.rows.map((x) => x.opened)),
      closeMs: median(r.rows.map((x) => x.closeMs)),
      warnings: r.warnings.length,
      siblingLostAt: firstLost === undefined ? null : firstLost + 1,
      green: !!r.final,
      retired,
      alive: r.alive,
      met:
        !r.warnings.length &&
        firstLost === undefined &&
        !!r.final &&
        (policy === 'borrowed' ? retired === 0 : r.alive === 0),
    }
  })
  return { policy, rows, met: rows.every((x) => x.met) }
})
assert.equal(versions.size, 1)
store.save(out)
console.log(JSON.stringify(result, null, 2))
