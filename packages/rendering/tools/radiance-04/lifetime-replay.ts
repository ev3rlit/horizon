/** Report the first initialization separately from recurring live bytes. */
import assert from 'node:assert/strict'
import { archive, apis, passes, checkGroup } from './archive'
import { median } from './measure'

type Row = {
  cycle: number
  usage: { usedSize: number; backingStorageSize: number }
  dom: { nodes: number; jsEventListeners: number; documents: number }
  survivors: string[][]
  shallow: Record<string, number> | null
}
type Run = {
  api: string
  session: string
  trial: number
  browser: string
  build: string
  fixture: string
  samples: Row[]
}
const [folder, out] = process.argv.slice(2)
const name = (api: string, n: number) => 'lifetime-' + api + '-' + n + '.json'
const raw = archive(
  folder,
  apis.flatMap((api) => passes.map((n) => name(api, n))),
)
const versions = new Set<string>()
const reports = apis.map((api) => {
  const series: Run[] = passes.map((n) => JSON.parse(raw.get(name(api, n))))
  checkGroup(series)
  const items = series.map(({ api: backend, trial, browser, build, fixture, samples }) => {
    assert.equal(api, backend)
    assert(build && fixture && browser)
    versions.add(build + fixture + browser)
    assert.equal(samples.length, 11)
    for (const [i, r] of samples.entries()) {
      assert.equal(r.cycle, i)
      assert.equal(r.survivors.length, i)
      if ([0, 1, 5, 10].includes(i)) {
        assert(r.shallow && r.shallow.code > 0)
        assert(Object.values(r.shallow).every((x) => Number.isSafeInteger(x) && x >= 0))
      }
    }
    const end = samples[10]
    const delta = (i: number, j: number) => {
      const from = samples[i],
        to = samples[j]
      return {
        heap: to.usage.usedSize - from.usage.usedSize,
        backing: to.usage.backingStorageSize - from.usage.backingStorageSize,
        code: to.shallow!.code - from.shallow!.code,
        nodes: to.dom.nodes - from.dom.nodes,
        listeners: to.dom.jsEventListeners - from.dom.jsEventListeners,
      }
    }
    return {
      trial,
      first: delta(0, 1),
      warm: delta(1, 5),
      last: delta(5, 10),
      survivors: end.survivors.flat(),
      peak: Math.max(...samples.map((r) => r.survivors.flat().length)),
    }
  })
  const typical = (part: 'first' | 'warm' | 'last') =>
    Object.fromEntries(
      (['heap', 'backing', 'code', 'nodes', 'listeners'] as const).map((k) => [
        k,
        median(items.map((r) => r[part][k])),
      ]),
    )
  return { api, first: typical('first'), warm: typical('warm'), last: typical('last'), items }
})
assert.equal(versions.size, 1)
raw.save(out)
console.log(JSON.stringify(reports, null, 2))
