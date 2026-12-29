// Charge every distinct material-specific graph, scalar record and function body to
// its owner. A definition is shared only if two different catalogue IDs use identical bytes.
import { canonical } from '../../../../../packages/rendering/src/ir/data'
import {
  catalogRevision,
  catalogEntries,
} from '../../../../../examples/rendering/materials/catalog/entries'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const [root, ledger] = process.argv.slice(2)
// Historical reports retain their own directory when checking a new release.
const output = (path: string) => (ledger ? join(ledger, path) : new URL(path, import.meta.url))
const read = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'))
const size = (x: unknown) => Buffer.byteLength(canonical(x))
const {
  revision,
  contents,
}: {
  revision: string
  contents: { id: string; use: string; packages: { path: string; digest: string }[] }[]
} = read('index.json')
assert.equal(revision, catalogRevision)
const owners = new Map<string, Set<string>>()
let packageBytes = 0,
  host = 0,
  files = 0
for (const entry of contents) {
  for (const { path, digest } of entry.packages) {
    const packet = read(path)
    assert.equal(packet.digest, digest)
    const { graph } = packet
    assert.equal(graph.catalog.use, entry.use)
    packageBytes += size(packet)
    host += size(packet.host)
    files++
    for (const def of graph.definitions) {
      const key = canonical(def)
      if (!owners.has(key)) owners.set(key, new Set())
      owners.get(key)!.add(entry.id)
    }
  }
}
const shared = [...owners].filter(([, s]) => s.size > 1)
const rows = []
for (const item of catalogEntries) {
  const entry = contents.find((e) => e.id === item.id)
  assert.ok(entry)
  const unique = new Set<string>()
  const documents = new Set<string>()
  let largest = 0,
    raw = 0
  for (const { path } of entry.packages) {
    const packet = read(path)
    const { definitions, ...graph } = packet.graph
    largest = Math.max(largest, size(packet))
    raw += size(packet)
    documents.add(canonical(graph))
    for (const def of definitions) {
      const key = canonical(def)
      if (owners.get(key)!.size === 1) unique.add(key)
    }
  }
  const bytes = size({
    item,
    documents: [...documents].map((x) => JSON.parse(x)),
    definitions: [...unique].map((x) => JSON.parse(x)),
  })
  rows.push({ id: item.id, documents: documents.size, definitions: unique.size, bytes, raw, largest })
}
rows.sort((a, b) => b.bytes - a.bytes)
assert.equal(rows.length, 903)
assert.equal(files, 972)
const result = {
  catalogRevision,
  packageBytes,
  hostCopiesBytes: host,
  sharedDefinitions: shared.length,
  sharedBytes: size(shared.map(([s]) => JSON.parse(s))),
  keys: rows.length,
  files,
  maximum: rows[0],
  largestPackage: Math.max(...rows.map((r) => r.largest)),
  over: rows.filter((r) => r.bytes > 100 * 1024),
}
console.log(JSON.stringify(result))
if (!ledger)
  assert.equal(JSON.parse(readFileSync(output('bytes.json'), 'utf8')).catalogRevision, revision)
writeFileSync(output('bytes.json'), JSON.stringify(result, null, 2) + '\n')
writeFileSync(
  output('bytes.tsv'),
  [
    'id\tdocuments\tdefinitions\tbytes\tallPackageBytes\tlargestPackage',
    ...rows.map((r) => Object.values(r).join('\t')),
  ].join('\n') + '\n',
)
assert.deepEqual(result.over, [])
