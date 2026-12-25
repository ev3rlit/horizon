import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { z } from 'zod'
import { manifestName, manifestSchema, validateManifest } from '../src/manifest.js'
import { createRegistry, operationSchema } from '../src/index.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

const draft = {
  kind: 'everlight.project',
  version: 1,
  id: 'north-pass',
  name: '설원 🌨️',
  entrypoints: { world: 'worlds/summit.json', game: 'game.yaml' },
  dependencies: { '@studio/effects': '0.2.0' },
  workspaces: ['view.YmL'],
}
test('project-manifest and validate project agree on nested paths, file extensions, labels and dependency keys', () => {
  const external = z.fromJSONSchema(cli(['get', 'schema', 'project-manifest']).value)
  const response = z.fromJSONSchema(operationSchema(createRegistry(), 'validate', 'project', 'response'))
  function check(input: unknown, valid: boolean) {
    const result = validateManifest(input)
    assert.equal(result.ok, valid, JSON.stringify(input))
    const envelope = {
      protocolVersion: '1',
      requestId: 'sample',
      ok: true,
      value: { valid: true, manifest: input },
    }
    for (const status of [
      manifestSchema.safeParse(input),
      external.safeParse(input),
      response.safeParse(envelope),
    ]) {
      assert.equal(status.success, valid, JSON.stringify(input))
    }
  }
  for (const world of [
    'world.json',
    '00.봉우리.yaml',
    '..cache/부두.YmL',
    '.demo/rows.x.JsOn',
    'maps/a b/..west/summit.json',
    '.../a.b.yaml',
    'maps/.yaml',
  ]) {
    check({ ...draft, entrypoints: { world } }, true)
  }
  for (const world of [
    '/north.yaml',
    'C:/north.yaml',
    'a\\b.json',
    'a//b.json',
    'a/../b.json',
    '../a.yml',
    './moon.yaml',
    'a/./b.yaml',
    'x/a.txt',
    'x/b.yml\n',
    'wrong.json/',
    '../.json',
    'a/🌲/../b.yaml',
    'a/\u0000.json',
    '//share/api.yaml',
  ]) {
    const bad = { ...draft, entrypoints: { world } }
    check(bad, false)
    const result = validateManifest(bad)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'manifest.path')
    assert.deepEqual(result.error.path, ['entrypoints', 'world'])
  }
  for (const label of ['', '   ', '　', '\u00a0', '\n', 'line\rbreak', 'bad\x7f']) {
    check({ ...draft, name: label }, false)
    check({ ...draft, dependencies: { [label]: '1' } }, false)
    check({ ...draft, dependencies: { package: label } }, false)
  }
})

test('a folder project resolves its declarations relative to the manifest and keeps precise error locations', async (t) => {
  const { dir, call } = await project(t)
  const destination = join(dir, 'work')
  await mkdir(join(destination, 'worlds'), { recursive: true })
  await copyFile(
    join(root, 'examples/studio/worlds/01-boreal.json'),
    join(destination, draft.entrypoints.world),
  )
  await copyFile(join(dir, 'game.yaml'), join(destination, 'game.yaml'))
  await writeFile(join(destination, 'view.YmL'), 'kind: view\n')
  const file = 'work/' + manifestName
  const path = join(dir, file)
  const args = ['validate', 'project', '--read-only', '-f', file]
  const text = JSON.stringify(draft, null, 2)
  await writeFile(path, text)
  assert.deepEqual(call(args).value, { valid: true, manifest: draft })
  assert.equal(await readFile(path, 'utf8'), text)
  const invalid = text.replace('worlds/summit', 'worlds/../summit')
  await writeFile(path, invalid)
  const issue = call(args, 1)
  assert.equal(issue.error.code, 'manifest.path')
  const at = issue.locations[0]
  assert.equal(at.file, file)
  assert.deepEqual(at.source, ['entrypoints', 'world'])
  assert.match(invalid.slice(at.start.offset, at.end.offset), /worlds\/\.\.\/summit/)
  assert.equal(await readFile(path, 'utf8'), invalid)
})
