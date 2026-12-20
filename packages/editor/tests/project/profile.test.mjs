import assert from 'node:assert/strict'
import { test } from 'node:test'
import io from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixture, forest, control, manifestName, manifest } from './fixture.mjs'
import { createProfile, profileName } from '../../../../desktop/project-profile.cjs'
import { createProjectHost } from '../../../../desktop/project.cjs'
import initial from '../../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const success = async (response) => {
  const result = await response
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
const refuses = async (response, code) => {
  const result = await response
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}
async function sample(t) {
  const tmp = await io.mkdtemp(join(tmpdir(), 'profile-'))
  t.after(() => io.rm(tmp, { recursive: true, force: true, maxRetries: 3 }))
  const f = await fixture(tmp)
  const profile = join(tmp, 'userData')
  await io.mkdir(profile)
  const file = join(profile, profileName)
  const connect = (deps = {}) => {
    const h = createProjectHost({
      select: async () => f.root,
      notify() {},
      profile: createProfile(profile),
      ...deps,
    })
    t.after(() => h.dispose())
    const send = (kind, data) => h.run({ kind, ...data })
    return { send, close: () => h.dispose() }
  }
  async function remember() {
    const { send, close } = connect()
    const { session } = await success(send('choose'))
    await success(send('read', { session, path: forest }))
    const { documentId } = await success(send('read', { session, path: control }))
    await success(send('activate', { session }))
    const state = {
      path: control,
      explorer: { expanded: [''], width: 288, hidden: false },
      activeTab: 'canvas-1',
      layout: { ...initial, documents: { world: control } },
      selections: { 'world/scene': 'west-guard' },
    }
    await success(send('remember', { session, documentId, state, root: 'different-root' }))
    close()
    return { session, documentId, state }
  }
  return { tmp, f, profile, file, connect, remember }
}
test('normal exit binds UI state to one selected root, grants a new session and reads the current JSON', async (t) => {
  const { f, file, connect, remember } = await sample(t)
  assert.equal(await success(connect().send('resume')), null)
  const saved = await remember()
  const text = await io.readFile(file, 'utf8')
  assert.doesNotMatch(text, /different-root|session":|architecture|\bhash\b/)
  assert.equal(JSON.parse(text).root, await io.realpath(f.root))
  assert.equal((await io.stat(file)).mode & 0o777, 0o600)
  const { send } = connect()
  await f.write(control, JSON.stringify({ ...f.world, name: 'After exit' }))
  const recent = await success(send('resume', { root: '/', path: 'bad' }))
  assert.ok(!JSON.stringify(recent).includes(f.root))
  assert.notEqual(recent.session, saved.session)
  assert.deepEqual(recent.state, saved.state)
  const current = await success(send('read', { session: recent.session, path: control }))
  assert.equal(current.documentId, saved.documentId)
  assert.equal(JSON.parse(current.text).name, 'After exit')
  await refuses(send('read', { session: saved.session, path: control }), 'project.expired')
  await refuses(send('remember', saved), 'project.expired')
  assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
})
test('a replacement folder, changed project id or revoked root access never receives authority', async (t) => {
  const { tmp, f, connect, remember } = await sample(t)
  await remember()
  const moved = join(tmp, 'moved')
  await io.rename(f.root, moved)
  await refuses(connect().send('resume'), 'project.missing')
  await io.cp(moved, f.root, { recursive: true })
  await refuses(connect().send('resume'), 'project.moved')
  await io.rename(f.root, join(tmp, 'copy'))
  await io.rename(moved, f.root)
  await io.chmod(f.root, 0)
  try {
    await refuses(connect().send('resume'), 'project.permission')
  } finally {
    await io.chmod(f.root, 0o700)
  }
  await f.write(manifestName, JSON.stringify({ ...manifest, id: 'different' }))
  await refuses(connect().send('resume'), 'project.manifest')
  assert.deepEqual(await f.read(forest), f.bytes[forest])
})
test('untrusted profile data cannot redirect reads, and a link never receives writes', async (t) => {
  const { tmp, file, connect, remember } = await sample(t)
  await remember()
  const data = JSON.parse(await io.readFile(file, 'utf8'))
  await io.writeFile(file, '{broken')
  await refuses(connect().send('resume'), 'project.profile')
  await io.writeFile(
    file,
    JSON.stringify({ ...data, state: { ...data.state, path: '../outside.yaml' } }),
  )
  await refuses(connect().send('resume'), 'project.scope')
  await success(connect().send('forget'))
  assert.equal(await success(connect().send('resume')), null)
  const foreign = join(tmp, 'other.json')
  await io.writeFile(foreign, 'do not touch')
  await io.rename(file, file + '.old')
  await io.symlink(foreign, file)
  await refuses(connect().send('resume'), 'project.profile')
  await refuses(connect().send('forget'), 'project.profile')
  assert.equal(await io.readFile(foreign, 'utf8'), 'do not touch')
})
test('a failed private write retains the previous state and leaves no sibling temporary', async (t) => {
  const { file, profile, connect, remember } = await sample(t)
  await remember()
  const old = await io.readFile(file)
  const { send } = connect({
    profile: createProfile(profile, {
      ...io,
      rename: async () => {
        throw new Error('injected')
      },
    }),
  })
  await refuses(send('forget'), 'project.replace')
  assert.deepEqual(await io.readFile(file), old)
  assert.deepEqual(await io.readdir(profile), [profileName])
})
