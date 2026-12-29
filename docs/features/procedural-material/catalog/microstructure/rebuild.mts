// Link from the compact input ledger, without reading a cached graph file.
// Rejected attempts still consume their serial numbers. They are never
// substituted for successful renders or used to generate a release.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  catalogEntry,
  composeCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { microstructureSchema } from '../../../../../examples/rendering/materials/catalog/types'
import { checkLedger, records } from './ledger.mjs'
import { keyOf, original } from './prior.mjs'
import { log } from './evidence.mjs'

const [root] = process.argv.slice(2)
assert.ok(root)
const take = (stem: string) =>
  root === 'offline' ? log(stem + '.jsonl.gz') : records(join(root, stem + '.jsonl'))
const queue = take('submissions')
checkLedger(queue)
const rejected = new Set(
  take('observations').flatMap((e) => (e.status === 'rejected' ? [e.serial] : [])),
)
const used = new Set()
const mismatches = []
let verified = 0
for (const { id, key, base, params, serial } of queue) {
  assert.equal(base, original.get(id).samples[1].key)
  if (rejected.has(serial)) continue
  const entry = catalogEntry(id)
  if (!used.has(id)) {
    assert.equal(keyOf(composeCatalogEntry({ ...entry, microstructure: undefined })), base, id)
    used.add(id)
  }
  const microstructure = microstructureSchema.parse(params)
  const composed = composeCatalogEntry({ ...entry, microstructure })
  if (keyOf(composed) !== key) mismatches.push({ serial, id })
  else verified++
  if (serial % 2000 === 0) console.log(serial, verified, mismatches.length)
}
console.log({
  subjects: used.size,
  submitted: queue.length,
  excluded: rejected.size,
  verified,
  mismatches: mismatches.length,
  examples: mismatches.slice(0, 4),
})
assert.equal(used.size, 608)
assert.equal(verified + rejected.size, queue.length)
