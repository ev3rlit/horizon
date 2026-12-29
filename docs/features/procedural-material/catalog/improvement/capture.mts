// Development split only. Four independent linear planes are retained outside the repository for scoring.
import { writeFileSync, readFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createMaterialGraph, bakeMaterial } from '@everlight/rendering/material'
import {
  catalogHost,
  catalogEntries,
  openCatalogEntry,
  catalogVariants,
} from '../../../../../examples/rendering/materials/catalog/index'
import assert from 'node:assert/strict'
const [out, part, count, ...selected] = process.argv.slice(2)
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
mkdirSync(out, { recursive: true })
let done = 0
for (const [i, entry] of catalogEntries.entries()) {
  if (i % Number(count) !== Number(part) || (selected.length && !selected.includes(entry.id))) continue
  assert.ok(entry.extentM)
  for (const variant of [undefined, ...catalogVariants(entry.id)]) {
    const source = openCatalogEntry(entry.id, variant)
    const name = entry.id + (variant ? '~' + variant : '')
    const file = join(out, name)
    const key = hash(JSON.stringify(source))
    if (existsSync(file + '.json') && existsSync(file + '.bin')) {
      const saved = JSON.parse(readFileSync(file + '.json', 'utf8'))
      if (saved.key !== key) throw Error('A frozen stage already exists at ' + file)
      if (hash(readFileSync(file + '.bin')) === saved.sha256) continue
    }
    const state = createMaterialGraph({ ...catalogHost, source }).read()
    assert.ok(state.valid && state.plan)
    const raw: Buffer[] = []
    for (const n of [128, 24]) {
      const tile = bakeMaterial(state.plan.surface, { width: n, height: n, extentM: entry.extentM })
      for (const plane of tile.planes)
        raw.push(Buffer.from(plane.buffer, plane.byteOffset, plane.byteLength))
    }
    const data = Buffer.concat(raw)
    const metadata = {
      id: entry.id,
      variant,
      extentM: entry.extentM,
      key,
      sha256: hash(data),
      steps: state.plan.steps.length,
      digest: state.digest,
    }
    writeFileSync(file + '.part', data)
    renameSync(file + '.part', file + '.bin')
    writeFileSync(file + '.json', JSON.stringify(metadata) + '\n')
    if (++done % 10 === 0) console.log(part, done, entry.id)
  }
}
console.log({ part, done })
