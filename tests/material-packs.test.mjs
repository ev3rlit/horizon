import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { catalogEntries, catalogVariants, openCatalogEntry } from '@everlight/materials'
import * as poly from '@everlight/pack-poly-haven'
import * as selected from '@everlight/pack-poly-haven/reconstructions'
import { lava } from '@everlight/pack-iceland-volcanic'
import { materialPrimitives, restoreMaterialGraph } from '@everlight/rendering/material'

test('Poly Haven selects all 878 catalog keys and their variants, without optical extras', () => {
  assert.equal(catalogEntries.length, 903)
  assert.equal(poly.entries.length, 878)
  assert.equal(new Set(poly.entries.map((entry) => entry.use)).size, 878)
  for (const entry of poly.entries) {
    assert.match(entry.use, /^catalog\.ph\./)
    for (const variant of [undefined, ...catalogVariants(entry.id)]) {
      const graph = poly.open(entry.use, variant)
      assert.equal(graph.catalog.use, entry.use)
      assert.equal(graph.catalog.variant, variant)
      assert.deepEqual(graph.source.bindings, [])
    }
  }
  assert.throws(() => poly.open('brass'), RangeError)
  assert.throws(() => poly.open('sand_01', 'missing'), RangeError)
  assert.deepEqual(poly.open('rock_01'), openCatalogEntry('rock_01'))
})

test('selected reconstructions and Icelandic lava replay with only public primitives', () => {
  const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
  assert.equal(Object.keys(selected).length, 6)
  assert.equal(lava.bundle.graph.catalog.use, 'rock.icelandicLava@2')
  for (const { bundle } of [...Object.values(selected), lava]) {
    assert.deepEqual(bundle.graph.source.bindings, [])
    assert.ok(restoreMaterialGraph(bundle, host, bundle.digest).read().valid)
  }
})

test('runtime pack entries exclude the authoring catalog, examples and experiment files', async () => {
  for (const name of [
    'pack-iceland-volcanic',
    'pack-poly-haven/reconstructions',
    'materials/installed',
  ]) {
    const { metafile } = await build({
      stdin: { contents: 'export * from "@everlight/' + name + '"', resolveDir: process.cwd() },
      bundle: true,
      write: false,
      metafile: true,
      platform: 'node',
      format: 'esm',
    })
    for (const path of Object.keys(metafile.inputs)) {
      assert.doesNotMatch(
        path,
        /^(examples|docs|artifacts)\/|^libraries\/materials\/catalog\/(?!installed\.ts$)/,
      )
    }
  }
})
