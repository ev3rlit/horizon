import assert from 'node:assert/strict'
import { readFile, writeFile, rename, copyFile, cp, link, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { opening } from './model-session.js'

const spec = new URL('../../../docs/features/procedural-modeling/verification/v5/', import.meta.url)
const file = 'axles/project.yaml'
const target = 'axles.model.json'

test('pack model exports only linked sources and will not replace an existing package', async (t) => {
  const { dir, run } = await opening(t)
  await cp(new URL('axles/', spec), join(dir, 'axles'), { recursive: true })
  await writeFile(join(dir, 'axles', 'orphan.yaml'), 'not part of the model')
  const pack = ['pack', 'model', '-f', file, '--output', target]
  const preview = (await run([...pack, '--dry-run', '--read-only'])).value
  await assert.rejects(readFile(join(dir, target)), { code: 'ENOENT' })
  const report = (await run(pack)).value
  assert.equal(report.digest, preview.digest)
  assert.equal(await readFile(join(dir, target), 'utf8'), await readFile(new URL(target, spec), 'utf8'))
  assert.equal((await run(pack, 1)).error.code, 'revision.conflict')
})

for (const format of [file, target])
  test('one model edit survives inspection and re-open through ' + format, async (t) => {
    const { dir, run } = await opening(t)
    await cp(new URL('axles/', spec), join(dir, 'axles'), { recursive: true })
    await copyFile(new URL(target, spec), join(dir, target))
    const path = join(dir, format),
      original = await readFile(path, 'utf8')
    const inspect = ['inspect', 'model', '-f', format]
    const edit = ['edit', 'model', '-f', format]
    const incoming = (await run(inspect)).value
    assert.equal(incoming.model.meshes, 1)
    assert.equal(incoming.model.instances, 4)
    assert.equal(incoming.arguments[0].field, 'bedLength')
    const request = [...edit, '--call', 'axles', '--field', 'bedLength', '--value', '2080']
    const preview = (await run([...request, '--dry-run', '--read-only'])).value
    assert.equal(preview.model.values.bedLength, 2080)
    assert.equal(await readFile(path, 'utf8'), original)
    assert.equal((await run(request, 1)).error.code, 'revision.required')
    const commit = [...edit, '--with', '-', '--expected-revision', incoming.revision]
    const report = (await run(commit, 0, preview.requests)).value
    assert.equal(report.nextRevision, preview.nextRevision)
    assert.equal((await run(commit, 1, preview.requests)).error.code, 'revision.conflict')
    const loaded = (await run(inspect)).value
    assert.equal(loaded.model.values.bedLength, 2080)
    assert.equal(loaded.revision, report.savedRevision)
    assert.equal(await readFile(path, 'utf8'), original.replace('bedLength: 1580', 'bedLength: 2080'))
    if (format === file) {
      const dep = join(dir, 'axles/layout.yaml')
      await copyFile(dep, dep + '.new')
      await rename(dep + '.new', dep)
      assert.equal(
        (await run([...request, '--expected-revision', loaded.revision], 1)).error.code,
        'revision.conflict',
      )
    }
  })

test('project imports refuse symlinks and repeated physical identities', async (t) => {
  const { dir, run } = await opening(t)
  await cp(new URL('axles/', spec), join(dir, 'axles'), { recursive: true })
  const dep = join(dir, 'axles/layout.yaml')
  await rename(dep, dep + '.copy')
  await symlink(dep + '.copy', dep)
  const inspect = ['inspect', 'model', '-f', file]
  assert.equal((await run(inspect, 1)).error.code, 'model.project.path')
  await rename(dep, dep + '.link')
  await link(join(dir, file), dep)
  assert.equal((await run(inspect, 1)).error.code, 'model.project.path')
})
