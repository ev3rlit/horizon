// Cross-check each 128 and 24 observation against the authoring graph (or
// replay the declarations alone offline). The 25 named defaults are aliases.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createMaterialGraph } from '@everlight/rendering/material'
import {
  catalogEntries,
  catalogHost,
  catalogRevision,
  catalogVariants,
  openCatalogEntry,
  composeCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { hash, lines, readCandidate } from '../improvement/reference.mjs'
import { keyOf, index } from './prior.mjs'
import { log, linesOf } from './evidence.mjs'
const [root] = process.argv.slice(2)
assert.ok(root)
const offline = root === 'offline'
const lookup = index(
  lines('frozen-graphs.jsonl').filter((r) => r.stage === 'final'),
  'name',
)
const picked = index(log('selection.jsonl'))
assert.equal(lookup.size, 997)
assert.equal(picked.size, 608)
const old = execFileSync(
  process.execPath,
  ['docs/features/procedural-material/catalog/make-catalog.mjs', '--previous'],
  { maxBuffer: 8 << 20 },
)
assert.equal(hash(old), 'd585dfda0cba794d86abe13e9ffcf49ee7b5fbf6b4e0d559ddbde1452810a625')
const data = execFileSync(
  process.execPath,
  ['docs/features/procedural-material/catalog/make-catalog.mjs'],
  { maxBuffer: 8 << 20 },
)
assert.equal(hash(data), hash(readFileSync('examples/rendering/materials/catalog/data.ts')))
const observed = offline ? index(log('frozen-graphs.jsonl.gz'), 'name') : null
const out = []
const count = { entries: 0, variants: 0, aliases: 0, unaltered: 0 }
for (const entry of catalogEntries) {
  const { id, microstructure } = entry
  assert.deepEqual(picked.get(id)?.params, microstructure, id)
  const named = []
  for (const variant of [undefined, ...catalogVariants(id)]) {
    const name = id + (variant ? '~' + variant : '')
    const prior = lookup.get(name)
    const source = openCatalogEntry(id, variant)
    const origin = composeCatalogEntry({ ...entry, microstructure: undefined }, variant)
    assert.equal(keyOf(origin), prior.key, name)
    const key = keyOf(source)
    const graph = createMaterialGraph({ ...catalogHost, source }).read()
    assert.ok(graph.valid && graph.plan, name)
    const digest = graph.digest
    const steps = graph.plan.steps.length
    let sha256, raw128
    if (offline) {
      const record = observed!.get(name)
      assert.deepEqual([record.key, record.digest, record.steps], [key, digest, steps], name)
      sha256 = record.sha256
      raw128 = record.raw128
    } else {
      const { meta, tile } = readCandidate(root, 'final', name)
      assert.deepEqual(
        [meta.id, meta.variant, meta.key, meta.digest, meta.steps],
        [id, variant, key, digest, steps],
        name,
      )
      sha256 = meta.sha256
      raw128 = keyOf(tile.planes.map((plane) => hash(plane)))
    }
    if (!microstructure) {
      assert.deepEqual([key, digest, sha256], [prior.key, prior.digest, prior.sha256], name)
      count.unaltered++
    } else if (!variant) {
      const chosen = picked.get(id)
      assert.deepEqual([key, digest], [chosen.key, chosen.digest], id)
    }
    if (variant) count.variants++
    named.push(sha256)
    out.push({ stage: 'final', name, digest, key, steps, sha256, raw128 })
  }
  if (entry.family.startsWith('X')) {
    assert.ok(named.slice(1).includes(named[0]), id)
    count.aliases++
  }
  if (++count.entries % 100 === 0) console.log(count.entries, id)
}
assert.deepEqual([count.entries, count.aliases, count.variants, out.length], [903, 25, 94, 997])
out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
const content = linesOf(out)
if (offline) assert.equal(hash(content), hash(linesOf([...observed!.values()])))
else {
  const file = join(root, 'frozen-graphs.jsonl')
  if (existsSync(file)) assert.equal(hash(content), hash(readFileSync(file)))
  else writeFileSync(file, content, { flag: 'wx' })
}
console.log({ catalogRevision, ...count, sha256: hash(content) })
