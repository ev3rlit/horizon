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

test('Concurrent folder approvals and cancelled dialogs leave sibling handles usable', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'editor-rl-multi-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'inputs.json'), '{}')
  const choices = []
  const window = picker(() => new Promise((resolve) => choices.push(resolve)))
  const a = window.run({ kind: 'open' })
  const b = window.run({ kind: 'open' })
  const cancelled = window.run({ kind: 'open' })
  choices[1](root)
  const second = await b
  choices[2]()
  assert.equal(await cancelled, undefined)
  choices[0](root)
  const first = await a
  assert.notEqual(first.id, second.id)
  const read = ({ id }) =>
    window.run({ kind: 'readRange', id, name: 'inputs.json', start: 0, length: 2 })
  assert.equal(String(await read(first)), '{}')
  assert.equal(String(await read(second)), '{}')
  await window.run({ kind: 'close', id: first.id })
  await assert.rejects(read(first))
  assert.equal(String(await read(second)), '{}')
  const late = window.run({ kind: 'open' })
  window.clear()
  choices[3](root)
  await assert.rejects(late)
  await assert.rejects(read(second))
})
