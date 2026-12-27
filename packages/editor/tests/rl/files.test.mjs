import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { picker } from '../../../../desktop/rl-records.cjs'
test('Window-bound import only reads approved byte ranges and revokes stale handles', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'editor-rl-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'inputs.json'), '{"id":"x"}')
  await writeFile(join(root, 'unrelated.js'), '')
  const a = picker(() => root),
    b = picker(() => root)
  const { id, files } = await a.run({ kind: 'open' })
  assert.deepEqual(files, [{ name: 'inputs.json', size: 10 }])
  const read = { kind: 'readRange', id, name: 'inputs.json', start: 1, length: 4 }
  assert.equal(String(await a.run(read)), '"id"')
  await assert.rejects(b.run(read))
  await assert.rejects(a.run({ ...read, name: '../inputs.json' }))
  await assert.rejects(a.run({ ...read, length: 65537 }))
  await writeFile(join(root, 'inputs.json'), '{}')
  await assert.rejects(a.run(read))
  a.clear()
  await assert.rejects(a.run(read))
  await symlink(join(root, 'inputs.json'), join(root, 'failed.json'))
  await assert.rejects(a.run({ kind: 'open' }))
})
