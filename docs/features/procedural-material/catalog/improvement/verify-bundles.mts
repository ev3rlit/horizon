// Join each installed 12-square sample to the exact graph used for 128 and 24.
// The material-graph and bundle digests have distinct domains.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMaterialGraph, bakeMaterial, packMaterialGraph } from '@everlight/rendering/material'
import {
  catalogHost,
  catalogRevision,
  openCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog'
import { lines, hash } from './reference.mjs'
const [root, ledger] = process.argv.slice(2)
const load = (name: string, legacy = name) =>
  ledger
    ? readFileSync(join(ledger, name), 'utf8')
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s))
    : lines(legacy)
const manifest = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8'))
assert.equal(manifest.revision, catalogRevision)
const records = load('frozen-graphs.jsonl').filter((row: any) => row.stage === 'final')
const rows = new Map<string, any>(records.map((r: any) => [r.name, r]))
const replay = load('replay.jsonl', '../replay.jsonl')
const names = new Set()
const expected = new Map(manifest.contents.map((r: any) => [r.id, r]))
for (const { id, variant, digest, sample, steps } of replay) {
  const name = id + (variant ? '~' + variant : '')
  assert.ok(!names.has(name))
  names.add(name)
  const source = openCatalogEntry(id, variant)
  const metadata = rows.get(name)
  const graph = createMaterialGraph({ ...catalogHost, source }).read()
  assert.ok(graph.valid && graph.plan && graph.catalog?.extentM)
  assert.equal(graph.digest, metadata.digest, name)
  assert.equal(hash(JSON.stringify(source)), metadata.key, name)
  assert.equal(graph.plan.steps.length, steps, name)
  const packed = packMaterialGraph(source, catalogHost)
  assert.equal(packed.digest, digest, name)
  const item = (expected.get(id) as any).packages.find((p: any) => p.variant === variant)
  assert.equal(item.digest, digest)
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, item.path), 'utf8')),
    JSON.parse(JSON.stringify(packed)),
  )
  const result = bakeMaterial(graph.plan.surface, {
    width: 12,
    height: 12,
    extentM: graph.catalog.extentM,
  })
  const proof = createHash('sha256')
  for (const plane of result.planes) proof.update(plane)
  assert.equal(proof.digest('hex'), sample, name)
  if (names.size % 100 === 0) console.log(names.size, name)
}
assert.equal(names.size, 972)
assert.equal(expected.size, 903)
const summary = {
  revision: catalogRevision,
  keys: expected.size,
  graphSamples: names.size,
  verifiedBundledSamples: names.size,
  extent: 'full UV',
  grid: [12, 12],
  replay: hash(JSON.stringify(replay)),
  graphs: hash(JSON.stringify(records)),
}
const output = ledger ? join(ledger, 'bundle-check.json') : new URL('bundle-check.json', import.meta.url)
if (!ledger) assert.equal(JSON.parse(readFileSync(output, 'utf8')).revision, catalogRevision)
writeFileSync(output, JSON.stringify(summary, null, 2) + '\n')
console.log(summary)
