/** Package installation is explicitly requested and uses a fresh destination. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { packMaterialGraph, createMaterialGraph } from '@everlight/rendering/material'
import { catalogEntries, catalogHost, catalogVariants, catalogRevision, openCatalogEntry } from './index'

const root = process.argv[2]
if (!root) throw new Error('Expected a new installation directory')
mkdirSync(root)
const save = (name: string, value: unknown) =>
  writeFileSync(join(root, name), JSON.stringify(value) + '\n', { flag: 'wx' })
const contents = []
for (const entry of catalogEntries) {
  const packages = []
  const variants = catalogVariants(entry.id)
  const states = entry.family.startsWith('X') ? variants : [undefined, ...variants]
  for (const [i, variant] of states.entries()) {
    const file = openCatalogEntry(entry.id, variant)
    if (entry.extentM === null) {
      const session = createMaterialGraph({ ...catalogHost, source: file })
      if (!session.read().valid) throw Error(entry.id + ' invalid draft')
      save(entry.id + '.draft.json', session.save())
      continue
    }
    const bundle = packMaterialGraph(file, catalogHost)
    const path = entry.id + '.' + i + '.json'
    save(path, bundle)
    packages.push({ path, digest: bundle.digest, ...(variant && { variant }) })
  }
  contents.push({
    id: entry.id,
    use: entry.use,
    packages,
    ...(!packages.length && { blocked: 'extentM' }),
  })
}
// The manifest is the publication marker. A failed candidate is never an installation.
save('index.json', { version: 1, revision: catalogRevision, contents })
console.log({
  keys: contents.length,
  published: contents.filter((e) => e.packages.length).length,
  packages: contents.flatMap((e) => e.packages).length,
})
