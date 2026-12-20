import test from 'node:test'
import assert from 'node:assert/strict'
import io from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { harness, change } from './harness.mjs'
import { forest, control } from './fixture.mjs'
const failure = (code = 'EIO') => {
  throw Object.assign(new Error('injected in test host'), { code })
}
const clean = async (f) =>
  assert.deepEqual((await io.readdir(f.path('worlds'))).sort(), [
    'control.world.json',
    'forest.world.yaml',
  ])
for (const stage of ['permission', 'readonly', 'create', 'write', 'sync', 'replace']) {
  test(
    stage + ' failure retains original and edit, removes temporary file and permits retry',
    async (t) => {
      let fail = true
      const { projects, edit, disk, f } = await harness(t, {
        io: {
          ...io,
          async access(file, mode) {
            if (fail && mode === constants.W_OK && stage === 'permission') failure('EACCES')
            return io.access(file, mode)
          },
          async open(file, ...args) {
            if (fail && args[0] === 'wx' && stage === 'create') failure()
            const handle = await io.open(file, ...args)
            if (fail && args[0] === 'wx') {
              if (stage === 'write')
                handle.writeFile = async () => {
                  await handle.write('short')
                  failure()
                }
              if (stage === 'sync') handle.sync = async () => failure()
            }
            return handle
          },
          async rename(...args) {
            if (fail && stage === 'replace') failure()
            return io.rename(...args)
          },
        },
      })
      await io.chmod(f.path(forest), stage === 'readonly' ? 0o444 : 0o640)
      await edit(510)
      assert.ok(projects.dirty)
      assert.equal(await projects.save(), false)
      assert.equal(projects.error.code, 'project.' + stage)
      assert.ok(projects.error.message)
      assert.equal(projects.failedSave, true)
      assert.equal(projects.dirty, true)
      assert.deepEqual(await f.read(forest), f.bytes[forest])
      await clean(f)
      fail = false
      await io.chmod(f.path(forest), 0o640)
      assert.equal(await projects.save(), true)
      assert.equal(projects.error, undefined)
      assert.equal(projects.dirty, false)
      assert.deepEqual(await disk(), change(f.world, 510))
      assert.equal((await io.stat(f.path(forest))).mode & 0o777, 0o640)
      await clean(f)
    },
  )
}
for (const [what, modify] of [
  ['document comment', (text) => '# author notes\n' + text],
  ['inline comment', (text) => text.replace('version: 1', 'version: 1 # author notes')],
  ['nested comment', (text) => text.replace('height: 470', 'height: 470 # author notes')],
  ['trailing comment', (text) => text + '\n# end\n'],
  ['anchor', (text) => text.replace('version: 1', 'version: &ver 1')],
  ['explicit tag', (text) => text.replace('version: 1', 'version: !!int 1')],
  ['directive', (text) => '%YAML 1.2\n---\n' + text],
]) {
  test('source with ' + what + ' is readable but cannot be silently normalized', async (t) => {
    const { projects, edit, f } = await harness(t, {
      prepare: (f) => f.write(forest, modify(f.bytes[forest].toString())),
    })
    const original = await f.read(forest)
    await edit(505)
    assert.equal(await projects.save(), false)
    assert.equal(projects.error.code, 'project.lossy')
    assert.deepEqual(await f.read(forest), original)
    assert.ok(projects.dirty)
    await clean(f)
  })
}
test('a quoted hash is text, BOM and CRLF are preserved', async (t) => {
  const { projects, edit, f, disk } = await harness(t, {
    prepare: (f) =>
      f.write(
        forest,
        '\uFEFF' +
          f.bytes[forest].toString().replace('Boreal Reach', '"Forest #21"').replaceAll('\n', '\r\n'),
      ),
  })
  await edit(510)
  assert.equal(await projects.save(), true)
  const text = (await f.read(forest)).toString()
  assert.equal(text.charCodeAt(0), 0xfeff)
  assert.doesNotMatch(text, /(^|[^\r])\n/)
  assert.equal((await disk()).name, 'Forest #21')
})
test('write in the flush window and identical-byte replacement are checked before publish', async (t) => {
  let replace
  const { projects, edit, f } = await harness(t, {
    io: {
      ...io,
      async open(file, ...args) {
        const handle = await io.open(file, ...args)
        if (args[0] === 'wx' && replace) {
          const flush = handle.sync.bind(handle)
          handle.sync = async () => {
            await flush()
            await replace()
          }
        }
        return handle
      },
    },
  })
  await edit(501)
  replace = async () => f.write(forest, 'updated externally')
  assert.equal(await projects.save(), false)
  assert.equal(projects.error.code, 'project.conflict')
  assert.equal((await f.read(forest)).toString(), 'updated externally')
  await clean(f)
  await f.write(forest, f.bytes[forest])
  replace = async () => {
    const next = join(f.root, 'another')
    await io.writeFile(next, f.bytes[forest])
    await io.rename(next, f.path(forest))
  }
  assert.equal(await projects.save(), false)
  assert.equal(projects.error.code, 'project.conflict')
  assert.deepEqual(await f.read(forest), f.bytes[forest])
  await clean(f)
})
test('JSON writes only to the selected JSON, validates full data', async (t) => {
  const { projects, f } = await harness(t)
  await projects.open(control)
  assert.equal(projects.file.path, control)
  projects.editor.input('pinned', 'height', '520')
  await projects.editor.commit('pinned')
  assert.equal(await projects.save(), true)
  assert.deepEqual(JSON.parse(await f.read(control)), change(f.world, 520))
  assert.deepEqual(await f.read(forest), f.bytes[forest])
})
