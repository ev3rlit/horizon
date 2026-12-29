// Summarize zones at the reference pitch. Only scalar statistics are saved.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { read } from '../improvement/reference.mjs'
import { readNativeReference } from '../improvement/native-reference.mjs'
import { layout } from './layout.mjs'
import { faceStatistics, regionStatistics } from './facets.mjs'
import { measuredLayout } from './register.mjs'
import { scope, original, geometry, reference, keyOf } from './prior.mjs'

const [root, folder, ...subset] = process.argv.slice(2)
const dir = join(folder, 'regions')
mkdirSync(dir, { recursive: true })
const available = scope(join(root, 'native/after-graphs'))
assert.ok(subset.every((id) => available.has(id)))
let done = 0
for (const [id, roles] of available) {
  if (subset.length && !subset.includes(id)) continue
  const file = join(dir, id + '.json')
  const { basisHash, sourceHash } = original.get(id)
  const input = reference.get(id)
  const grid = geometry.get(id)
  assert.equal(keyOf(input), sourceHash, id)
  assert.equal(keyOf(grid), basisHash, id)
  if (existsSync(file)) {
    const item = read(file)
    assert.deepEqual(
      [item.id, item.roles, item.basisHash, item.sourceHash],
      [id, roles, basisHash, sourceHash],
    )
    continue
  }
  const { set, negativeZ } = readNativeReference(root, input, grid)
  const registration = measuredLayout(folder, id)
  let faces = null
  if (registration?.courses) {
    const data = layout(set, !negativeZ, (axis: unknown) => {
      faces = faceStatistics(set, registration, axis)
    })
    assert.ok(faces)
    assert.deepEqual(
      { id, roles, basisHash, sourceHash, ...data },
      read(join(folder, 'layout', id + '.json')),
      id,
    )
  }
  const stats = { id, roles, basisHash, sourceHash, faces, region: regionStatistics(set) }
  writeFileSync(file, JSON.stringify(stats) + '\n', { flag: 'wx' })
  if (++done % 25 === 0 || subset.length) console.log(id, done, JSON.stringify(faces ?? stats.region))
}
console.log('surveyed', done)
