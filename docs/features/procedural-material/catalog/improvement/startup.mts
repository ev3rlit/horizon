// Bundle this entry alone and run it with read access to the installation only.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { installedMaterials } from '../../../../../examples/rendering/materials/catalog/installed'
const [root, revision] = process.argv.slice(2)
assert.ok(root && revision)
const entries: string[] = []
const load = async (name: string) => {
  entries.push(name)
  return readFile(join(root, name))
}
const now = () => performance.now()
const t = now()
const library = await installedMaterials(load, { revision, maxBytes: 128 * 1024 })
const index = now()
assert.equal(library.stats().count, 903)
const selected = library.search('oak')
const a = selected.find((i) => i.id === 'black_oak_veneer')!
const b = selected.find((i) => i.id === 'grey_oak_veneer_02')!
const query = now()
assert.deepEqual(entries, ['index.json'])
const first = await library.open(a.id)
const opened = now()
const second = await library.open(b.id)
const changed = now()
const again = await library.open(a.id)
const resumed = now()
assert.equal(first.read().digest, again.read().digest)
assert.notEqual(first, again)
assert.notEqual(second.read().digest, again.read().digest)
assert.deepEqual(entries, ['index.json', a.id + '.0.json', b.id + '.0.json'])
assert.equal(library.stats().hits, 1)
console.log(
  JSON.stringify({
    revision,
    openingMs: {
      index: index - t,
      search: query - index,
      first: opened - query,
      replace: changed - opened,
      cached: resumed - changed,
    },
    ...library.stats(),
    selected: [a.id, b.id],
    files: entries,
    unselectedReads: entries.filter(
      (e) => e !== 'index.json' && ![a.id + '.0.json', b.id + '.0.json'].includes(e),
    ).length,
  }),
)
library.close()
assert.equal(library.stats().bytes, 0)
