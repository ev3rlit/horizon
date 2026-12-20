import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, readdir, readFile, unlink, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { cli } from '../../../cli/tests/process.ts'
import { fixture, manifest, manifestName, forest } from './fixture.mjs'
import { createForestLab } from '../../scripts/forest-lab.mjs'
import { readManifest } from '../../../cli/src/manifest.ts'
import { checkProject } from '../../src/model/project.ts'
const sample = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'manifest-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return fixture(dir)
}
const validate = (root, status = 0) =>
  cli(['validate', 'project', '-f', manifestName, '--project', root, '--read-only'], status)
test('Forest Lab is a valid folder manifest and does not overwrite an existing project', async (t) => {
  const f = await sample(t)
  await assert.rejects(createForestLab(f.root), { code: 'EEXIST' })
  assert.deepEqual(await f.read(forest), f.bytes[forest])
  assert.deepEqual(validate(f.root).value, { valid: true, manifest })
})

test('folder manifest and CLI share structure, source paths and separate file checks', async (t) => {
  const f = await sample(t)
  await mkdir(f.path('gameplay'))
  await mkdir(f.path('workspaces'))
  await f.write('gameplay/game.yaml', 'version: 1\ncompose: []\n')
  await f.write(
    'workspaces/world.editor.json',
    await readFile(
      new URL('../../../../docs/features/spatial-editor/boreal.workspace.json', import.meta.url),
    ),
  )
  const extended = {
    ...manifest,
    entrypoints: { ...manifest.entrypoints, game: 'gameplay/game.yaml' },
    workspaces: ['workspaces/world.editor.json'],
    dependencies: { '@engine/core': '1.0.0' },
  }
  const check = async (value, code, path) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    if (text !== undefined) await f.write(manifestName, text)
    else await unlink(f.path(manifestName))
    const calls = []
    const result = await checkProject(text, async (file) => {
      calls.push(file)
      return (await f.read(file)).toString()
    })
    const response = validate(f.root, code ? 1 : 0)
    assert.equal(result.ok, response.ok, JSON.stringify(response))
    if (code) {
      assert.deepEqual([result.error.code, result.error.path], [code, path])
      assert.deepEqual([response.error.code, response.error.path], [code, path])
      if (path.length) assert.ok(response.locations.some((d) => d.file === manifestName))
      if (!readManifest(text).ok) assert.deepEqual(calls, [])
    } else {
      assert.deepEqual(response.value.manifest, result.value)
      assert.deepEqual(result.value, value)
    }
    console.log('CLI and editor', code ?? 'valid', path ?? calls)
  }
  await check(manifest)
  await check(extended)
  for (const [key, value, reason] of [
    ['version', 3, 'version'],
    ['kind', 'world', 'kind'],
    ['id', 'bad id', 'schema'],
    ['name', '  ', 'schema'],
    ['dependencies', [], 'schema'],
    ['workspaces', false, 'schema'],
  ]) {
    await check({ ...manifest, [key]: value }, 'manifest.' + reason, [key])
  }
  await check({ ...manifest, entrypoints: {} }, 'manifest.schema', ['entrypoints', 'world'])
  for (const world of [
    '../forest.json',
    'worlds/../control.json',
    '/outside.yaml',
    'C:\\outside.yaml',
    '//outside/world.json',
  ]) {
    await check({ ...manifest, entrypoints: { world } }, 'manifest.path', ['entrypoints', 'world'])
  }
  await check({ ...manifest, workspaces: ['../editor.json'] }, 'manifest.path', ['workspaces', 0])
  await check({ ...manifest, entrypoints: { world: forest, game: 7 } }, 'manifest.schema', [
    'entrypoints',
    'game',
  ])
  await check('{"version":1,"version":1}', 'manifest.syntax', [])
  await unlink(f.path('workspaces/world.editor.json'))
  await check(extended, 'manifest.unavailable', ['workspaces', 0])
  await unlink(f.path('gameplay/game.yaml'))
  await check(extended, 'manifest.unavailable', ['entrypoints', 'game'])
  await f.write(forest, 'name: invalid\n')
  await check(manifest, 'manifest.world', ['entrypoints', 'world'])
  await f.write(forest, 'world: [1\n')
  await check(manifest, 'manifest.declaration', ['entrypoints', 'world'])
  await unlink(f.path(forest))
  assert.ok(readManifest(JSON.stringify(manifest)).ok)
  await check(manifest, 'manifest.unavailable', ['entrypoints', 'world'])
  await check(undefined, 'manifest.missing', [])
  assert.ok(!(await readdir(f.root)).includes(manifestName))
})

test('the CLI cannot resolve a manifest reference through a symlink outside the project', async (t) => {
  const f = await sample(t)
  const outside = join(f.root, '..', 'outside.json')
  await writeFile(outside, f.bytes[forest])
  await unlink(f.path(forest))
  await symlink(outside, f.path(forest))
  const response = validate(f.root, 1)
  assert.equal(response.error.code, 'manifest.unavailable')
  assert.deepEqual(response.error.path, ['entrypoints', 'world'])
})
