import {
  mkdtemp,
  writeFile,
  mkdir,
  readdir,
  readFile,
  rm,
  link,
  symlink,
  stat,
  chmod,
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readWorld, saveWorld } from '../desktop/files.cjs'

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'everlight-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}
test('Desktop reads only bounded JSON files and decodes UTF-8 strictly', async (t) => {
  const dir = await workspace(t)
  const file = join(dir, '상한.JSON')
  await writeFile(file, Buffer.alloc(1024 * 1024, 65))
  assert.equal((await readWorld(file)).text.length, 1024 * 1024)
  await writeFile(file, Buffer.alloc(1024 * 1024 + 1))
  await assert.rejects(readWorld(file), /1 MiB/)
  await writeFile(file, Buffer.from([0xff]))
  await assert.rejects(readWorld(file), /UTF-8/)
  await assert.rejects(readWorld(join(dir, '상한.txt')), /JSON/)
  await mkdir(join(dir, '디렉터리.json'))
  await assert.rejects(readWorld(join(dir, '디렉터리.json')), /일반/)
})
test('A save publishes a whole sibling file and does not truncate another copy', async (t) => {
  const dir = await workspace(t)
  const file = join(dir, '산맥.json'),
    old = join(dir, '이전.json')
  const before = JSON.stringify({ version: 1, name: '산맥' })
  const after = JSON.stringify({ version: 1, name: '새 산맥' })
  await saveWorld(file, before)
  await link(file, old)
  if (process.platform !== 'win32') await chmod(file, 0o640)
  await saveWorld(file, after)
  assert.deepEqual(await readWorld(file), { name: '산맥.json', text: after })
  assert.equal(await readFile(old, 'utf8'), before)
  if (process.platform !== 'win32') {
    assert.equal((await stat(file)).mode & 0o777, 0o640)
    const alias = join(dir, '가리킴.json')
    await symlink(file, alias)
    await assert.rejects(saveWorld(alias, before), /일반/)
  }
  for (const bad of ['{', '{}', 'null', '별'.repeat(350000)]) await assert.rejects(saveWorld(file, bad))
  await assert.rejects(saveWorld(join(dir, '산맥.txt'), before), /json/)
  assert.equal((await readWorld(file)).text, after)
  assert.ok(!(await readdir(dir)).some((name) => name.endsWith('.tmp')))
})
