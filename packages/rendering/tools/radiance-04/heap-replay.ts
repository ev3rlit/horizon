/** Compare retained heap with the same row allocations, with/without a live log. */
import assert from 'node:assert/strict'
import { archive, apis, passes, checkGroup } from './archive'
import { median } from './measure'
type Usage = {
  usedSize: number
  totalSize: number
  embedderHeapUsedSize: number
  backingStorageSize: number
}
type Block = { first: number; last: number; bytes: number; retained: number; max: number; min: number }
type Pass = {
  api: string
  session: string
  trial: number
  policy: string
  browser: string
  build: string
  field: { cells: number; pages: number }
  first: { uploadBytes: number; estimatedBytes: number }
  warm: Block
  blocks: Block[]
  samples: { stage: string; before: Usage; after: Usage }[]
}
const [dir, out] = process.argv.slice(2)
const groups = apis.flatMap((api) => ['retain', 'discard'].map((policy) => ({ api, policy })))
const file = (api: string, policy: string, n: number) => ['heap', api, n, policy].join('-') + '.json'
const records = archive(
  dir,
  groups.flatMap(({ api, policy }) => passes.map((n) => file(api, policy, n))),
)
const sessions = new Set<string>(),
  builds = new Set<string>()
const summaries = groups.map(({ api, policy }) => {
  const rows = passes.map((n) => {
    const r: Pass = JSON.parse(records.get(file(api, policy, n)))
    assert(r.api === api && r.policy === policy && r.trial === n && r.build && r.browser)
    assert.equal(r.field.cells, 131072)
    assert.equal(r.first.uploadBytes, 526776)
    assert.equal(r.warm.last - r.warm.first + 1, 180)
    assert.equal(r.warm.retained, 0)
    assert.equal(r.blocks.length, 6)
    assert(!sessions.has(r.session))
    sessions.add(r.session)
    builds.add(r.build + '/' + r.browser)
    for (const [i, b] of r.blocks.entries()) {
      assert.equal(b.first, (r.blocks[i - 1] ?? r.warm).last + 1)
      assert.equal(b.last - b.first + 1, 600)
      assert.equal(b.retained, policy === 'retain' ? (i + 1) * 600 : 0)
    }
    const value = (stage: string) => {
      const item = r.samples.filter((s) => s.stage === stage)
      assert.equal(item.length, 1)
      return item[0]
    }
    const after = (stage: string) => value(stage).after.usedSize
    const freed = r.samples
      .filter((s) => s.stage.startsWith('frame'))
      .map((s) => s.before.usedSize - s.after.usedSize)
    const checkpoints = r.blocks.map((_, i) => after('frame' + 600 * (i + 1)) - after('warm'))
    return {
      trial: n,
      session: r.session,
      fieldDelta: after('field') - after('empty'),
      fieldReleased: after('field') - after('releaseField'),
      checkpoints,
      retained: after('frame3600') - after('warm'),
      ledgerReleased: after('frame3600') - after('clear'),
      afterClear: after('clear') - after('warm'),
      sceneReleased: after('clear') - after('dispose'),
      final: after('dispose') - after('releaseField'),
      gcMedian: median(freed),
      backingDelta: value('frame3600').after.backingStorageSize - value('warm').after.backingStorageSize,
      transfer: r.warm.bytes + r.blocks.reduce((n, b) => n + b.bytes, 0),
      estimatedRange: Math.max(...r.blocks.map((b) => b.max)) - Math.min(...r.blocks.map((b) => b.min)),
    }
  })
  checkGroup(rows)
  const metrics = [
    'fieldDelta',
    'fieldReleased',
    'retained',
    'ledgerReleased',
    'afterClear',
    'sceneReleased',
    'final',
    'gcMedian',
    'backingDelta',
    'transfer',
    'estimatedRange',
  ] as const
  return {
    api,
    policy,
    medians: Object.fromEntries(metrics.map((k) => [k, median(rows.map((r) => r[k]))])),
    rows,
  }
})
assert.equal(builds.size, 1)
records.save(out)
console.log(JSON.stringify(summaries, null, 2))
