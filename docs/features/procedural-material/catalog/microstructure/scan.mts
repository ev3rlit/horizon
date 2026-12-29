import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readNativeReference } from '../improvement/native-reference.mjs'
import { read } from '../improvement/reference.mjs'
import { original, geometry, reference, scope, keyOf } from './prior.mjs'
import { layout } from './layout.mjs'
const [root, folder, p = '0', count = '1', ...ids] = process.argv.slice(2)
const dir = join(folder, 'layout')
mkdirSync(dir, { recursive: true })
let done = 0
for (const [i, [id, roles]] of [...scope(join(root, 'native/after-graphs'))].entries()) {
  if (i % +count !== +p || (ids.length && !ids.includes(id))) continue
  const file = join(dir, id + '.json')
  const { basisHash, sourceHash } = original.get(id)
  const input = reference.get(id),
    grid = geometry.get(id)
  assert.equal(keyOf(input), sourceHash)
  assert.equal(keyOf(grid), basisHash)
  if (existsSync(file)) {
    const cached = read(file)
    assert.deepEqual(
      [cached.id, cached.roles, cached.sourceHash, cached.basisHash],
      [id, roles, sourceHash, basisHash],
    )
    continue
  }
  const { set, negativeZ } = readNativeReference(root, input, grid)
  const record = { id, roles, basisHash, sourceHash, ...layout(set, !negativeZ) }
  writeFileSync(file, JSON.stringify(record) + '\n', { flag: 'wx' })
  if (++done % 12 === 0 || ids.length)
    console.log(p, done, id, record.axis, record[record.axis as 'x' | 'y'].cycles, record.cross.cycles)
}
console.log(p, 'done', done)
