// Reconstruct the two *closed* definitions. Baseline graphs do not need
// an old checkout or the original asset files at runtime.
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { createMaterialGraph } from '@everlight/rendering/material'
import {
  catalogRevision,
  catalogEntry,
  catalogHost,
  openCatalogEntry,
  composeCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { lines, hash } from '../improvement/reference.mjs'
import { ids, index, original, calls, affected } from './prior.mjs'

const [previous, folder, phase] = process.argv.slice(2)
assert.ok(folder && ['before', 'after'].includes(phase))
const root = resolve(folder)
assert.notEqual(root, resolve(previous))
const directory = join(root, 'native', phase + '-graphs')
mkdirSync(directory, { recursive: true })
for (const name of ['reference', 'grid', 'authoring']) {
  const target = resolve(previous, name),
    link = join(root, name)
  if (!existsSync(link)) symlinkSync(target, link, 'dir')
  assert.equal(realpathSync(link), realpathSync(target))
}
const before = phase === 'before'
const selected = before ? null : index(lines('../microstructure/selection.jsonl'))
if (selected) assert.equal(selected.size, 608)
const signatures = []
let impacted = 0
for (const id of ids) {
  const item = catalogEntry(id)
  const old = original.get(id).samples[1]
  const source = before
    ? composeCatalogEntry({ ...item, microstructure: undefined })
    : openCatalogEntry(id)
  const roles = calls(source),
    changed = affected(roles)
  const raw = JSON.stringify(source),
    key = hash(raw)
  const choice = selected?.get(id)
  const expected = choice ?? old
  if (changed) impacted++
  if (!before) {
    assert.equal(changed, Boolean(choice), id)
    assert.equal(changed, Boolean(item.microstructure), id)
    if (choice) assert.deepEqual(choice.params, item.microstructure)
  }
  assert.equal(key, expected.key, id)
  const state = createMaterialGraph({ ...catalogHost, source }).read()
  assert.ok(state.valid && state.plan, id)
  assert.equal(state.digest, expected.digest, id)
  const dest = join(directory, id + '.json')
  if (existsSync(dest)) assert.equal(hash(readFileSync(dest)), key, id)
  else writeFileSync(dest, raw, { flag: 'wx' })
  signatures.push({
    id,
    key,
    digest: state.digest,
    roles,
    steps: state.plan.steps.length,
    bytes: Buffer.byteLength(raw),
  })
}
assert.equal(impacted, 608)
const revision = before ? original.get(ids[0]).revision : catalogRevision
const manifest = { phase, revision, signatures }
const file = join(root, 'native', phase + '.json')
const text = JSON.stringify(manifest) + '\n'
if (existsSync(file)) assert.equal(hash(readFileSync(file)), hash(text))
else writeFileSync(file, text, { flag: 'wx' })
console.log({
  phase,
  revision,
  graphs: signatures.length,
  impacted,
  maxBytes: Math.max(...signatures.map((g) => g.bytes)),
})
