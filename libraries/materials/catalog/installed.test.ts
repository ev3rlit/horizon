import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packMaterialGraph } from '@everlight/rendering/material'
import { openCatalogEntry, catalogHost } from './index'
import { installedMaterials } from './installed'
const bytes = (input: unknown) => new TextEncoder().encode(JSON.stringify(input))
const revision = 'installed-1'
function documents() {
  const files = new Map<string, Uint8Array>()
  const contents = ['brass', 'skin'].map((id, n) => {
    const file = openCatalogEntry(id, n ? 'dry' : 'handle')
    const bundle = packMaterialGraph(file, catalogHost)
    const path = id + '.0.json'
    files.set(path, bytes(bundle))
    return {
      id,
      use: file.catalog!.use,
      packages: [{ path, digest: bundle.digest, variant: file.catalog!.variant }],
    }
  })
  const index = { version: 1, revision, contents }
  files.set('index.json', bytes(index))
  const requests: string[] = []
  const load = async (name: string) => {
    requests.push(name)
    return files.get(name)!
  }
  return { files, load, requests, index }
}
test('search opens only the index and concurrent material edits get distinct undo histories', async () => {
  const { load, requests, files } = documents()
  const lib = await installedMaterials(load, { revision })
  const [item] = lib.search('brass')
  assert.deepEqual(requests, ['index.json'])
  const [a, b] = await Promise.all([lib.open('brass'), lib.open(item.use, 'handle')])
  assert.deepEqual(requests, ['index.json', 'brass.0.json'])
  assert.equal(lib.stats().joined, 1)
  const original = b.read().digest
  assert.ok(a.apply({ op: 'set', as: 'material', input: 'oxide', value: 0.84 }).ok)
  assert.notEqual(a.read().digest, original)
  assert.equal(b.read().digest, original)
  files.get('brass.0.json')!.fill(0)
  assert.equal((await lib.open('brass')).read().digest, original)
  assert.equal(lib.stats().hits, 1)
  await assert.rejects(lib.open('brass', 'dry'))
  assert.equal(requests.length, 2)
  lib.close()
  assert.equal(lib.stats().bytes, 0)
  await assert.rejects(lib.open('skin'))
})
test('eviction, malformed bundles, substituted bindings and failed loads never leave an admitted cache entry', async () => {
  const { files, load, index } = documents()
  const a = files.get('brass.0.json')!,
    b = files.get('skin.0.json')!
  const lib = await installedMaterials(load, { revision, maxBytes: Math.max(a.length, b.length) })
  await lib.open('skin')
  await lib.open('brass')
  await lib.open('skin')
  assert.equal(lib.stats().bytes, b.length)
  assert.equal(lib.stats().reads, 3)
  files.set('brass.0.json', b)
  await assert.rejects(lib.open('brass'))
  files.set('brass.0.json', a)
  await lib.open('brass')
  assert.equal(lib.stats().reads, 5)
  assert.equal(lib.stats().pending, 0)
  await assert.rejects(installedMaterials(load, { revision: 'unknown' }))
  index.contents[0].packages[0].path = '../file.json'
  files.set('index.json', bytes(index))
  await assert.rejects(installedMaterials(load, { revision }))
  lib.close()
})
test('closing the reader before a pending load settles cannot repopulate it', async () => {
  const { files } = documents()
  let resume!: (data: Uint8Array) => void
  const lib = await installedMaterials(
    async (name) =>
      name === 'index.json'
        ? files.get(name)!
        : new Promise<Uint8Array>((r) => {
            resume = r
          }),
    { revision },
  )
  const request = lib.open('skin')
  await Promise.resolve()
  lib.close()
  resume(files.get('skin.0.json')!)
  await assert.rejects(request, /closed/)
  assert.equal(lib.stats().bytes, 0)
})
