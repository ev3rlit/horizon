// Three isolated invocations. The middle one has no access to the original installation.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  materialPrimitives,
  materialPalette,
  bakeMaterial,
  createMaterialGraph,
  packMaterialGraph,
  restoreMaterialGraph,
  type MaterialGraphFile,
} from '@everlight/rendering/material'
import { installedMaterials } from '../../../../../examples/rendering/materials/catalog/installed'

const [action, library, from, to, revision] = process.argv.slice(2)
assert.ok(['edit', 'open', 'check'].includes(action))
assert.ok(
  process.permission && !process.permission.has('child') && !process.permission.has('fs.write', library),
)
assert.equal(process.permission!.has('fs.read', library), action !== 'open')
let fetches = 0
globalThis.fetch = async () => {
  fetches++
  throw Error('No network in restart test')
}
const host = {
  functions: materialPrimitives,
  palette: materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
}
const files: string[] = []
const source =
  action === 'open'
    ? null
    : await installedMaterials(
        async (name) => {
          files.push(name)
          return readFileSync(join(library, name))
        },
        { revision, maxBytes: 128 * 1024 },
      )
const sha = (planes: readonly Float32Array[]) => {
  const d = createHash('sha256')
  for (const m of planes) {
    assert.ok(m.every(Number.isFinite))
    d.update(m)
  }
  return d.digest('hex')
}
const study = (s: ReturnType<typeof createMaterialGraph>) => {
  const m = s.read()
  assert.ok(m.valid && m.plan && m.lastGoodDigest === m.digest && m.catalog?.extentM)
  return sha(bakeMaterial(m.plan.surface, { extentM: m.catalog.extentM, width: 12, height: 12 }).planes)
}
const put = (path: string, value: unknown) =>
  writeFileSync(join(to, path), JSON.stringify(value) + '\n', { flag: 'wx' })
let count = 0
if (action === 'edit') {
  for (const entry of source!.search('')) {
    for (const { path, variant, digest } of entry.packages) {
      const session = await source!.open(entry.id, variant)
      assert.equal(packMaterialGraph(session.save(), host).digest, digest)
      const before = study(session)
      const edit = session.apply(
        { op: 'set', as: 'material', input: 'seed', value: 31 },
        session.read().digest,
      )
      assert.ok(edit.ok && edit.value.valid)
      const good = session.save(),
        goodRevision = session.read().digest
      const change = packMaterialGraph(good, host)
      assert.notEqual(change.digest, digest)
      const after = study(session)
      // Preserve the last known good source separately. An invalid graph alone owns no plan.
      const mistake = session.apply(
        { op: 'set', as: 'material', input: 'seed', value: -1 },
        goodRevision,
      )
      assert.ok(mistake.ok && !mistake.value.valid)
      assert.equal(mistake.value.lastGoodDigest, goodRevision)
      const draft = session.save()
      assert.throws(() => packMaterialGraph(draft, host))
      put(path, {
        id: entry.id,
        variant,
        path,
        digest,
        before,
        after,
        derived: change.digest,
        goodRevision,
        good,
        draft,
        draftRevision: session.read().digest,
      })
      count++
    }
  }
} else {
  for (const file of readdirSync(from).sort()) {
    assert.match(file, /^[A-Za-z0-9_-]+\.[0-9]+\.json$/)
    const data = JSON.parse(readFileSync(join(from, file), 'utf8'))
    const { id, variant, path, digest, before, after, derived } = data
    assert.equal(file, path)
    if (action === 'open') {
      const { good, draft, draftRevision, goodRevision } = data as {
        good: MaterialGraphFile
        draft: MaterialGraphFile
        draftRevision: string
        goodRevision: string
      }
      const isolated = createMaterialGraph({ ...host, source: draft })
      assert.equal(isolated.read().valid, false)
      assert.equal(isolated.read().plan, undefined)
      assert.throws(() => packMaterialGraph(isolated.save(), host))
      const session = createMaterialGraph({ ...host, source: good })
      assert.equal(session.read().digest, goodRevision)
      const reopened = session.apply({ op: 'load', source: draft }, goodRevision)
      assert.ok(reopened.ok && !reopened.value.valid && reopened.value.lastGoodDigest === goodRevision)
      assert.equal(session.read().digest, draftRevision)
      assert.throws(() => packMaterialGraph(session.save(), host))
      assert.ok(session.undo().ok)
      assert.equal(study(session), after)
      const packed = packMaterialGraph(session.save(), host)
      assert.equal(packed.digest, derived)
      put(path, { id, variant, path, digest, before, after, derived, packed })
    } else {
      const session = restoreMaterialGraph(data.packed, host, derived)
      assert.equal(study(session), after)
      assert.equal(packMaterialGraph(session.save(), host).digest, derived)
      const base = await source!.open(id, variant)
      assert.equal(study(base), before)
      assert.equal(packMaterialGraph(base.save(), host).digest, digest)
      console.log(JSON.stringify({ id, variant, path, digest, before, derived, after }))
    }
    count++
  }
}
assert.ok(count > 0)
assert.equal(fetches, 0)
assert.equal(files.length, source ? count + 1 : 0)
assert.equal(new Set(files).size, files.length)
source?.close()
assert.equal(source?.stats().bytes ?? 0, 0)
console.error(JSON.stringify({ action, count, reads: files.length, fetches }))
