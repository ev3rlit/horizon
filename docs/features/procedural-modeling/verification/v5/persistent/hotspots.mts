// Keep paths local. Count a sampled stack at most once for each ancestor label.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createHash } from 'node:crypto'
import type { Profiler } from 'node:inspector'
const raw = readFileSync(process.argv[2])
const { nodes, samples }: Profiler.Profile = JSON.parse(raw.toString())
if (!samples?.length) throw Error('Missing CPU samples')
const parent = new Map<number, number>(),
  labels = new Map<number, string>()
for (const n of nodes) {
  const { url, functionName } = n.callFrame
  const file = basename(url.split('?')[0]) || 'runtime'
  labels.set(n.id, file + (functionName ? ' ' + functionName : ''))
  for (const child of n.children ?? []) parent.set(child, n.id)
}
const self = new Map<string, number>(),
  inclusive = new Map<string, number>()
const tally = (table: Map<string, number>, name: string) => table.set(name, (table.get(name) ?? 0) + 1)
for (let id of samples) {
  tally(self, labels.get(id)!)
  const seen = new Set<string>()
  while (id) {
    seen.add(labels.get(id)!)
    id = parent.get(id) ?? 0
  }
  for (const label of seen) tally(inclusive, label)
}
const top = (counts: Map<string, number>) =>
  Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]).slice(0, 20))
console.log(
  JSON.stringify(
    {
      profileDigest: createHash('sha256').update(raw).digest('hex'),
      samples: samples.length,
      self: top(self),
      inclusive: top(inclusive),
    },
    null,
    2,
  ),
)
