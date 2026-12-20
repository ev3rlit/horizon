import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, symlink, readFile, writeFile, unlink, rename } from 'node:fs/promises'
import { fixture, forest, manifestName } from './fixture.mjs'
import { createProjectHost } from '../../../../desktop/project.cjs'
import io from 'node:fs/promises'

test('denied subdirectories are distinct from empty folders, and retry never grants access to a denied root', async (t) => {
  const { first } = await setup(t)
  await first.extra()
  let denied = await io.realpath(first.path('other'))
  const host = createProjectHost({
    select: async () => first.root,
    notify: () => {},
    io: {
      ...io,
      async readdir(folder, ...args) {
        if (folder === denied) throw Object.assign(new Error('denied'), { code: 'EACCES' })
        return io.readdir(folder, ...args)
      },
    },
  })
  t.after(() => host.dispose())
  const { session } = await success(host.run({ kind: 'choose' }))
  const list = () => host.run({ kind: 'list', session })
  const entries = await success(list())
  assert.deepEqual(
    entries.find((e) => e.path === 'other'),
    { kind: 'folder', path: 'other', denied: true },
  )
  assert.deepEqual(
    entries.find((e) => e.path === 'empty'),
    { kind: 'folder', path: 'empty' },
  )
  assert.ok(entries.some((e) => e.path === forest))
  assert.ok(!entries.some((e) => e.path.startsWith('other/')))
  await success(host.run({ kind: 'read', session, path: forest }))
  await success(host.run({ kind: 'activate', session }))
  denied = undefined
  const retry = await success(list())
  assert.ok(retry.some((e) => e.path === 'other/forest.world.yaml'))
  assert.ok(!retry.some((e) => e.denied))
  denied = await io.realpath(first.root)
  await refuses(list(), 'project.permission')
})

test('a read in flight cannot deliver a previous project after an activation', async (t) => {
  const { first, second } = await setup(t)
  const target = await io.realpath(first.path(forest))
  let selected = first.root
  const held = Promise.withResolvers(),
    started = Promise.withResolvers()
  let defer = false
  const host = createProjectHost({
    select: async () => selected,
    notify: () => {},
    io: {
      ...io,
      async open(file, ...args) {
        if (defer && file === target) {
          started.resolve()
          await held.promise
        }
        return io.open(file, ...args)
      },
    },
  })
  t.after(() => host.dispose())
  async function open() {
    const { session } = await success(host.run({ kind: 'choose' }))
    await success(host.run({ kind: 'read', session, path: forest }))
    await success(host.run({ kind: 'activate', session }))
    return session
  }
  const session = await open()
  defer = true
  const late = host.run({ kind: 'read', session, path: forest })
  await Promise.race([started.promise, late.then(() => assert.fail('read did not reach the delay'))])
  selected = second.root
  try {
    await open()
  } finally {
    held.resolve()
  }
  await refuses(late, 'project.expired')
})

const success = async (promise) => {
  const r = await promise
  assert.ok(r.ok, JSON.stringify(r))
  return r.value
}
const refuses = async (promise, code) => {
  const r = await promise
  assert.equal(r.ok, false, JSON.stringify(r))
  assert.equal(r.error.code, code)
}
async function setup(t) {
  const tmp = await mkdtemp(join(tmpdir(), 'host-'))
  const first = await fixture(tmp, 'Forest Lab')
  const second = await fixture(tmp, 'Second')
  let selected = first.root,
    subscriptions = [],
    signals = []
  const newWindow = () =>
    createProjectHost({
      select: async () => selected,
      watch: (_file, cb) => {
        const data = { cb, closed: false }
        subscriptions.push(data)
        return {
          close() {
            data.closed = true
          },
          on() {},
        }
      },
      notify: (e) => signals.push(e),
    })
  const host = newWindow()
  t.after(async () => {
    host.dispose()
    await rm(tmp, { recursive: true, force: true })
  })
  const choose = () => success(host.run({ kind: 'choose' }))
  const read = (session, path = forest) => host.run({ kind: 'read', session, path })
  const activate = (session) => host.run({ kind: 'activate', session })
  return {
    tmp,
    host,
    first,
    second,
    subscriptions,
    signals,
    newWindow,
    choose,
    read,
    activate,
    select: (path) => {
      selected = path
    },
  }
}
test('candidate is read only and tied to its window. A failed or cancelled switch keeps the active session', async (t) => {
  const { host, first, second, select, newWindow, choose, read, activate } = await setup(t)
  const { session } = await choose()
  const another = newWindow()
  t.after(() => another.dispose())
  const file = await success(read(session))
  assert.equal(file.text, first.bytes[forest].toString())
  await refuses(another.run({ kind: 'read', session, path: forest }), 'project.expired')
  await refuses(host.run({ kind: 'write', session, ...file, revision: 1 }), 'project.expired')
  await success(activate(session))
  select(null)
  const cancel = await host.run({ kind: 'choose' })
  assert.equal(cancel.error.kind, 'cancelled')
  assert.deepEqual(await success(read(session)), file)
  select(second.root)
  const b = await choose()
  await success(read(b.session))
  await second.write(manifestName, '{}')
  await refuses(activate(b.session), 'project.changed')
  assert.deepEqual(await success(read(session)), file)
  await success(host.run({ kind: 'release', session: b.session }))
  await refuses(read(b.session), 'project.expired')
  await second.write(manifestName, second.bytes[manifestName])
  const c = await choose()
  await success(read(c.session))
  await success(activate(c.session))
  await refuses(read(session), 'project.expired')
  await refuses(host.run({ kind: 'write', session, ...file, revision: 1 }), 'project.expired')
  assert.deepEqual(await first.read(forest), first.bytes[forest])
  host.dispose()
  await refuses(read(c.session), 'project.expired')
})
test('absolute, traversal, alias and forged writes cannot leave or replace the authorized file', async (t) => {
  const { tmp, host, first, choose, read, activate } = await setup(t)
  const outside = join(tmp, 'outside.yaml')
  await writeFile(outside, first.bytes[forest])
  await symlink(outside, first.path('escape.yaml'))
  await symlink(tmp, first.path('link'))
  const { session } = await choose()
  const file = await success(read(session))
  await success(activate(session))
  const entries = await success(host.run({ kind: 'list', session }))
  assert.ok(entries.some((e) => e.path === forest))
  assert.ok(!JSON.stringify(entries).includes(tmp))
  assert.ok(!entries.some((e) => e.path.startsWith('link') || e.path === 'escape.yaml'))
  for (const path of [
    outside,
    '../outside.yaml',
    'worlds/../../outside.yaml',
    'C:\\x.json',
    '//server/share',
    '..\\x.json',
    './worlds/forest.world.yaml',
    'escape.yaml',
    'link/outside.yaml',
    'worlds//forest.world.yaml',
    'a\0b.json',
  ]) {
    await refuses(read(session, path), 'project.scope')
    await refuses(host.run({ kind: 'write', session, ...file, path, revision: 1 }), 'project.scope')
  }
  await refuses(
    host.run({ kind: 'write', session, ...file, documentId: 'fake', revision: 1 }),
    'project.document',
  )
  await refuses(
    host.run({ kind: 'write', session, ...file, path: manifestName, revision: 1 }),
    'project.document',
  )
  await refuses(host.run({ kind: 'write', session, ...file, text: '{}', revision: 1 }), 'project.format')
  await unlink(first.path(forest))
  await symlink(outside, first.path(forest))
  await refuses(host.run({ kind: 'write', session, ...file, revision: 1 }), 'project.scope')
  assert.deepEqual(await readFile(outside), first.bytes[forest])
  assert.deepEqual(await first.read(manifestName), first.bytes[manifestName])
  await rename(first.root, join(tmp, 'moved'))
  await symlink(tmp, first.root)
  await refuses(host.run({ kind: 'list', session }), 'project.scope')
})
test('watch is idempotent and callbacks lose their authority on unsubscribe, switch and disposal', async (t) => {
  const { host, choose, read, activate, subscriptions, signals, second, select } = await setup(t)
  const { session } = await choose()
  await success(read(session))
  await success(activate(session))
  const command = (kind) => success(host.run({ kind, session }))
  await command('watch')
  await command('watch')
  assert.equal(subscriptions.length, 1)
  subscriptions[0].cb()
  assert.deepEqual(signals, [{ kind: 'changed', session }])
  await command('unwatch')
  subscriptions[0].cb()
  assert.equal(subscriptions[0].closed, true)
  await command('watch')
  select(second.root)
  const next = await choose()
  await success(read(next.session))
  await success(activate(next.session))
  assert.equal(subscriptions[1].closed, true)
  subscriptions[1].cb()
  await success(host.run({ kind: 'watch', session: next.session }))
  host.dispose()
  subscriptions[2].cb()
  assert.equal(subscriptions[2].closed, true)
  assert.equal(signals.length, 1)
})
