/** Report stale writes explicitly. The uncorrected 04A observations are evidence, not passes. */
import assert from 'node:assert/strict'
import { archive, passes, checkGroup } from './archive'
import { median } from './measure'
import { sha } from '../radiance-continuous-ledger'
const [folder, out] = process.argv.slice(2)
const file = (i: number) => 'generation-' + i + '.json'
const raw = archive(folder, passes.map(file))
type Case = {
  route: string
  nested: string
  ms: number
  before: number
  inner: number
  rejected: boolean
  revision: number
  value: number
  source: { radiance: number; position: number[] }
}
type Run = {
  session: string
  trial: number
  sources: string
  tool: string
  inputHash: string
  input: object
  cases: Case[]
}
const runs: Run[] = passes.map((i) => JSON.parse(raw.get(file(i))))
checkGroup(runs)
const kinds = ['row', 'axis', 'replace'].flatMap((r) => ['patch', 'replace'].map((n) => r + '-' + n))
const kind = (x: Case) => x.route + '-' + x.nested
for (const [i, r] of runs.entries()) {
  assert.equal(r.trial, i + 1)
  assert.equal(r.inputHash, sha(JSON.stringify(r.input)))
  for (const k of ['sources', 'tool', 'inputHash'] as const) assert.equal(r[k], runs[0][k])
  assert.deepEqual(r.cases.map(kind).sort(), kinds.toSorted())
  for (const c of r.cases) {
    assert(Number.isFinite(c.ms) && c.ms >= 0)
    assert.equal(c.before, 0)
    assert.equal(c.inner, 1)
    if (c.route === 'replace') assert(c.rejected)
    assert.equal(c.revision, c.rejected ? 1 : 2)
    assert.equal(c.source.radiance, c.rejected ? 44 : 17)
    assert.deepEqual(c.source.position, [!c.rejected && c.route === 'axis' ? 7 : 0, 0, 0])
    assert.equal(c.value, 11 + c.source.radiance)
  }
}
const results = kinds.map((name) => {
  const rows = runs.map((r) => r.cases.find((c) => kind(c) === name)!)
  return {
    name,
    overwritten: rows.filter((c) => !c.rejected).length,
    values: rows.map((x) => x.value),
    ms: median(rows.map((x) => x.ms)),
  }
})
raw.save(out)
console.log(
  JSON.stringify(
    {
      inputHash: runs[0].inputHash,
      sources: runs[0].sources,
      overwritten: results.reduce((n, r) => n + r.overwritten, 0),
      results,
    },
    null,
    2,
  ),
)
