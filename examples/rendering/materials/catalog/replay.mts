/** Standalone consumer. Bundle this entry alone to replay a library with no catalog or reference imports. */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createMaterialGraph,
  materialPalette,
  materialPrimitives,
  packMaterialGraph,
  restoreMaterialGraph,
  bakeMaterial,
  materialTiles,
  type MaterialBundle,
} from '@everlight/rendering/material'

const host = {
  functions: materialPrimitives,
  palette: materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
}
const root = process.argv[2]
const read = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'))
const index = read('index.json')
const seen = new Set()
const sha = (bytes: Float32Array[]) => {
  const digest = createHash('sha256')
  for (const plane of bytes) digest.update(plane)
  return digest.digest('hex')
}
for (const { id, use, packages, blocked } of index.contents) {
  assert.match(id, /^[\w-]+$/)
  assert.ok(!seen.has(use))
  seen.add(use)
  if (blocked) {
    assert.equal(packages.length, 0)
    const draft = createMaterialGraph({ ...host, source: read(id + '.draft.json') })
    assert.equal(draft.read().catalog?.extentM, null)
    assert.throws(() => packMaterialGraph(draft.save(), host))
    console.log(JSON.stringify({ id, status: 'incomplete', blocked }))
    continue
  }
  assert.ok(packages.length)
  for (const [i, { path, digest, variant }] of packages.entries()) {
    assert.equal(path, id + '.' + i + '.json')
    const bundle: MaterialBundle = read(path)
    const session = restoreMaterialGraph(bundle, host, digest)
    const initial = session.read()
    assert.equal(initial.catalog?.use, use)
    assert.equal(initial.catalog?.variant, variant)
    const grid = { width: 12, height: 12, extentM: initial.catalog!.extentM! }
    const planes = () => bakeMaterial(session.read().plan!.surface, grid).planes
    const expected = planes()
    assert.ok(
      expected.every((p) => p.every(Number.isFinite)),
      id,
    )
    for (const block of materialTiles(initial.plan!.surface, grid, 7)) {
      for (const [k, plane] of block.planes.entries()) {
        for (let y = 0; y < block.height; y++) {
          const a = ((block.y + y) * grid.width + block.x) * 4
          assert.deepEqual(
            plane.subarray(y * block.width * 4, (y + 1) * block.width * 4),
            expected[k].subarray(a, a + block.width * 4),
            id,
          )
        }
      }
    }
    const edit = session.apply({ op: 'set', as: 'material', input: 'seed', value: 31 }, initial.digest)
    assert.ok(edit.ok && edit.value.valid)
    const changed = packMaterialGraph(session.save(), host)
    assert.notEqual(changed.digest, digest)
    const derived = restoreMaterialGraph(JSON.parse(JSON.stringify(changed)), host, changed.digest)
    assert.deepEqual(bakeMaterial(derived.read().plan!.surface, grid).planes, planes())
    assert.ok(session.undo().ok)
    assert.equal(session.read().digest, initial.digest)
    const inline = session.apply({ op: 'inline', as: 'material' })
    assert.ok(inline.ok && inline.value.valid, id)
    assert.deepEqual(planes(), expected, id)
    assert.ok(session.undo().ok)
    assert.equal(packMaterialGraph(session.save(), host).digest, digest)
    console.log(
      JSON.stringify({
        id,
        variant,
        status: 'pass',
        digest,
        steps: initial.plan!.steps.length,
        sample: sha([...expected]),
      }),
    )
  }
}
