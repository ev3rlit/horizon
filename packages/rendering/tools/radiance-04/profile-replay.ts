/** Reclassify the original sample stacks. Attribute each noninitial sample
 * to exactly one bucket. The duration of an individual subcall is unknown. */
import assert from 'node:assert/strict'
import { archive, passes, checkGroup } from './archive'
import { sha } from '../radiance-continuous-ledger'
import { median } from './measure'

type Frame = { id: number; children: number[]; name: string; file: string; line: number }
type Recording = {
  name: string
  expected: number
  calls: number
  elapsedMs: number
  nodes: Frame[]
  samples: number[]
  deltas: number[]
}
type Run = {
  trial: number
  session: string
  inputHash: string
  input: object
  tool: string
  sources: string
  cases: Recording[]
}
const [folder, out] = process.argv.slice(2)
const keys = ['wallFull', 'wallExact', 'wallBounded', 'simple', 'alternating', 'patch', 'replace']
const files = passes.map((i) => 'profile-' + i + '.json')
const raw = archive(folder, files)
const series: Run[] = files.map((f) => JSON.parse(raw.get(f)))
checkGroup(series)
for (const r of series) {
  assert.equal(r.inputHash, sha(JSON.stringify(r.input)))
  for (const k of ['inputHash', 'tool', 'sources'] as const) assert.equal(r[k], series[0][k])
  assert.deepEqual(r.cases.map((x) => x.name).sort(), keys.toSorted())
}
const bins = [
  'gc',
  'visibility',
  'bounds',
  'integrateLeaves',
  'refine',
  'changes',
  'rowStore',
  'residency',
  'other',
] as const
function analyze(p: Recording) {
  const nodes = new Map(p.nodes.map((n) => [n.id, n]))
  const parent = new Map<number, number>()
  for (const node of p.nodes)
    for (const child of node.children) {
      assert(nodes.has(child) && !parent.has(child))
      parent.set(child, node.id)
    }
  function classify(id: number) {
    const stack: Frame[] = []
    for (let node = nodes.get(id); node; node = nodes.get(parent.get(node.id)!)) {
      assert(stack.length < p.nodes.length)
      stack.push(node)
    }
    if (stack.some((x) => x.name === '(garbage collector)')) return 'gc'
    if (
      stack.some(
        (x) =>
          x.file === 'hierarchy-visibility.ts' ||
          (x.file === 'profile.ts' && ['certify', 'alternating'].includes(x.name)),
      )
    )
      return 'visibility'
    for (const { file, name } of stack) {
      if (file === 'hierarchy.ts') {
        if (['groupBounds', 'angles', 'angular', 'sum'].includes(name)) return 'bounds'
        if (name === 'evaluate') return 'integrateLeaves'
        if (
          ['pop', 'push', 'cover', 'include'].includes(name) ||
          (name === 'integrate' && p.name !== 'wallFull')
        )
          return 'refine'
      }
      if (file === 'movement.ts') return 'changes'
      if (
        (file === 'hierarchy-store.ts' && name !== 'vectorAt') ||
        (file === 'hierarchy.ts' && ['replace', 'update'].includes(name))
      )
        return 'rowStore'
      if (file === 'hierarchy-tiles.ts') return 'residency'
    }
    return 'other'
  }
  const groups = new Map(p.nodes.map((n) => [n.id, classify(n.id)]))
  assert(
    p.elapsedMs >= 700 && p.calls > 0 && p.samples.length > 1 && p.deltas.length === p.samples.length,
  )
  const counts = Object.fromEntries(bins.map((k) => [k, 0]))
  for (const sample of p.samples.slice(1)) {
    const key = groups.get(sample)
    assert(key)
    counts[key]++
  }
  const total = p.samples.length - 1
  assert.equal(
    Object.values(counts).reduce((s, x) => s + x, 0),
    total,
  )
  const share = Object.fromEntries(bins.map((k) => [k, counts[k] / total]))
  return { samples: total, calls: p.calls, elapsedMs: p.elapsedMs, share }
}
const output = keys.map((name) => {
  const group = series.map((r) => r.cases.find((x) => x.name === name)!)
  assert.equal(new Set(group.map((x) => x.expected)).size, 1)
  const runs = group.map(analyze)
  const share = Object.fromEntries(bins.map((k) => [k, median(runs.map((r) => r.share[k]))]))
  return { name, share, runs }
})
assert.equal(
  series[0].cases.find((x) => x.name === 'patch')!.expected,
  series[0].cases.find((x) => x.name === 'replace')!.expected,
)
raw.save(out)
console.log(JSON.stringify(output, null, 2))
