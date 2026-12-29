// Decode the pinned development images at their measured extent. Cross-check both
// octave spectra against the previous run before doing any numerical fitting.
import assert from 'node:assert/strict'
import { mkdirSync, existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readNativeReference } from '../improvement/native-reference.mjs'
import { hash, lines, read } from '../improvement/reference.mjs'
import { bands, describe } from './measures.mts'
const [root, out, part = '0', count = '1', ...ids] = process.argv.slice(2)
assert.ok(out && Number.isInteger(+count) && Number.isInteger(+part) && +part >= 0 && +part < +count)
mkdirSync(out, { recursive: true })
const rows = (name: string) => new Map<string, any>(lines(name + '.jsonl').map((r) => [r.id, r]))
const graded = rows('bands-observations'),
  basis = rows('native-source')
let done = 0
for (const [i, input] of lines('source.jsonl').entries()) {
  const id = input.id
  if (i % +count !== +part || (ids.length && !ids.includes(id))) continue
  const old = graded.get(id),
    grid = basis.get(id)
  const { sourceHash, basisHash } = old
  assert.equal(sourceHash, hash(JSON.stringify(input)))
  assert.equal(basisHash, hash(JSON.stringify(grid)))
  const path = join(out, id + '.json')
  if (existsSync(path)) {
    const row = read(path)
    assert.deepEqual([row.id, row.sourceHash, row.basisHash], [id, sourceHash, basisHash])
    continue
  }
  const { set, negativeZ } = readNativeReference(root, input, grid)
  assert.deepEqual(bands(set, !negativeZ), old.source, id)
  const record = { id, sourceHash, basisHash, ...describe(set) }
  writeFileSync(path + '.part', JSON.stringify(record) + '\n')
  renameSync(path + '.part', path)
  if (++done % 30 === 0) console.log(part, done, id)
}
console.log('read', part, done)
