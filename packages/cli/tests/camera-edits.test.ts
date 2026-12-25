import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { declarationSource } from '../../../src/engine/authoring.js'
import { defineWorld, parseWorld, setKey } from '../../../src/engine/index.js'
import { parseArgv } from '../src/argv.js'
import { execute, createRegistry } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { root, processRun } from './process.js'
import { project, pin } from './sessions.js'

const original = readFileSync(root + 'examples/studio/worlds/01-boreal.json', 'utf8')
const base = parseWorld(original)
const pose = {
  eye: [50, 60, 70] as [number, number, number],
  target: [1, 2, 3] as [number, number, number],
  fov: 43,
}
const photo = JSON.stringify(pose)
const change = ['camera', '--world', '01-boreal', '--pose', '-', '--frame', '216']
const patch = ['camera-edit', '--stdin']
const file = 'worlds/01-boreal.json'
function outside(text: string, format: 'yaml' | 'json') {
  const where = declarationSource(text, format).span(['camera'])
  if (!where.ok) assert.fail(JSON.stringify(where.error))
  const { start, end } = where.value
  return [text.slice(0, start.offset), text.slice(end.offset)]
}
test('a plan pins the actual selected track, commits one source span and yields a checked inverse', async (t) => {
  const { dir, call } = await project(t)
  await mkdir(join(dir, 'worlds'))
  const path = join(dir, file)
  const text = '\uFEFF' + original.replaceAll('\n', '\r\n')
  await writeFile(path, text)
  const ino = (await stat(path)).ino
  const plan = call(['plan', ...change], 0, photo).value
  assert.equal(plan.applied, false)
  assert.equal(plan.changes.length, 1)
  assert.equal(plan.changes[0].at, 9)
  assert.deepEqual(plan.changes[0].after, pose)
  assert.deepEqual(call(['diff', ...change], 0, photo).value, plan)
  assert.deepEqual(call(['set', ...change, '--read-only', '--dry-run'], 0, photo).value, plan)
  const exported = processRun(['plan', ...change, '--pass-through', '--project', dir], photo)
  assert.equal(exported.status, 0, exported.stderr)
  const pinned = JSON.parse(exported.stdout)
  const expected = structuredClone(base)
  setKey(expected.camera, 9, pose)
  assert.deepEqual(pinned, {
    version: 1,
    kind: 'camera-edit',
    world: file,
    expectedRevision: plan.baseRevision,
    camera: expected.camera,
  })
  assert.deepEqual(call(['diff', ...patch], 0, exported.stdout).value, plan)
  const apply = ['apply', ...patch]
  assert.deepEqual(call([...apply, '--dry-run', '--read-only'], 0, exported.stdout).value, plan)
  assert.equal(call([...apply, '--read-only'], 1, exported.stdout).error.code, 'permission.denied')
  assert.equal(call(['set', ...change], 1, photo).error.code, 'revision.required')
  assert.equal(
    call([...apply, '--expected-revision', 'other'], 1, exported.stdout).error.code,
    'revision.conflict',
  )
  assert.equal((await stat(path)).ino, ino)
  assert.equal(await readFile(path, 'utf8'), text)
  const saved = call(apply, 0, exported.stdout).value
  assert.deepEqual(saved, { ...plan, applied: true })
  const after = await readFile(path, 'utf8')
  assert.deepEqual(parseWorld(after), expected)
  assert.deepEqual(outside(after, 'json'), outside(text, 'json'))
  assert.doesNotMatch(after, /(?<!\r)\n/)
  assert.equal(call(apply, 1, exported.stdout).error.code, 'revision.conflict')
  const undone = call(apply, 0, JSON.stringify(saved.undo)).value
  assert.equal(undone.applied, true)
  assert.deepEqual(parseWorld(await readFile(path, 'utf8')), base)
  assert.equal(call(apply, 0, JSON.stringify(undone.undo)).value.applied, true)
  assert.equal(await readFile(path, 'utf8'), after)
})
test('YAML block, flow and indentless collections retain unrelated comments, metadata and line endings', async (t) => {
  const { dir, call } = await project(t)
  const raw = JSON.parse(readFileSync(root + 'packages/cli/examples/starter.world.json', 'utf8'))
  const { camera, ...rest } = raw
  const lines = stringify(camera).trimEnd()
  for (const family of ['  ' + lines.replaceAll('\n', '\n  '), lines, JSON.stringify(camera)]) {
    const value = family.startsWith('[') ? ' ' + family : '\n' + family
    const text = (
      '\uFEFF# 고갯길\ncamera:' +
      value +
      '\n# preserve this line\n' +
      stringify(rest)
    ).replaceAll('\n', '\r\n')
    const path = join(dir, 'pass.yaml')
    await writeFile(path, text)
    const target = ['camera', '-f', 'pass.yaml', '--at', '5s', '--pose', '-']
    const plan = call(['plan', ...target], 0, photo).value
    const saved = call(['set', ...target, ...pin(plan.baseRevision)], 0, photo).value
    assert.equal(saved.applied, true)
    const after = await readFile(path, 'utf8')
    assert.deepEqual(outside(after, 'yaml'), outside(text, 'yaml'))
    assert.doesNotMatch(after, /(?<!\r)\n/)
    const expected = defineWorld(raw)
    setKey(expected.camera, 5, pose)
    assert.deepEqual(defineWorld(parse(after)), expected)
    const ino = (await stat(path)).ino
    const same = call(['apply', ...target, ...pin(saved.nextRevision)], 0, photo).value
    assert.deepEqual(same.changes, [])
    assert.equal(same.applied, false)
    assert.equal(same.baseRevision, same.nextRevision)
    assert.equal(same.undo, undefined)
    assert.equal((await stat(path)).ino, ino)
    assert.equal(await readFile(path, 'utf8'), after)
  }
})
test('a malformed, unpinned, or stale camera plan cannot publish or consume unrelated input', async (t) => {
  const { dir, call } = await project(t)
  await mkdir(join(dir, 'worlds'))
  const path = join(dir, file)
  await writeFile(path, original)
  const env = localEnvironment(dir)
  const expected = env.documents!.revision(original)
  const args = ['apply', ...patch]
  const spec = { version: 1, kind: 'camera-edit', world: file, camera: base.camera }
  const unpinned = call(args, 1, JSON.stringify(spec))
  assert.deepEqual(unpinned.error.path, ['expectedRevision'])
  assert.equal(call(['set', ...change, ...pin('stale')], 1, '{').error.code, 'revision.conflict')
  const malformed = { ...spec, expectedRevision: expected, camera: [] }
  assert.equal(call(args, 1, JSON.stringify(malformed)).locations[0].file, '-')
  assert.equal(await readFile(path, 'utf8'), original)
  const registry = createRegistry()
  const target = [
    'set',
    'camera',
    '-f',
    file,
    '--at',
    '7s',
    '--pose',
    '-',
    '--project',
    dir,
    ...pin(expected),
  ]
  const command = parseArgv(target, registry, 'race').command
  const newer = original + '\n'
  const result = await execute(
    command,
    {
      ...env,
      stdin: async () => photo,
      documents: {
        ...env.documents!,
        async commit(...args) {
          await writeFile(path, newer)
          await env.documents!.commit(...args)
        },
      },
    },
    registry,
  )
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), newer)
})

test('an existing key retains even the comments, spacing and numeric spelling of its untouched fields', async (t) => {
  const { dir, call } = await project(t)
  const file = join(dir, 'flight.yaml')
  const data = JSON.parse(readFileSync(root + 'packages/cli/examples/starter.world.json', 'utf8'))
  const { camera, ...other } = data
  const raw =
    stringify(other) +
    'camera:\n' +
    '  - at: 0    # home\n' +
    '    eye: [160, 400.00, 1840] # viewpoint\n' +
    '    target: [0, 140, -1200]\n' +
    '    fov: 49  # lens\n' +
    '  - ' +
    JSON.stringify(camera[1]) +
    ' # destination\n'
  await writeFile(file, raw)
  const next = { eye: [164, 400, 1840], target: [0, 141, -1200], fov: 50 }
  const cmd = ['camera', '-f', 'flight.yaml', '--pose', '-', '--frame', '0']
  const expected = call(['plan', ...cmd], 0, JSON.stringify(next)).value.baseRevision
  const updated = call(['set', ...cmd, ...pin(expected)], 0, JSON.stringify(next)).value
  assert.equal(
    await readFile(file, 'utf8'),
    raw.replace('[160,', '[164,').replace(', 140,', ', 141,').replace('fov: 49', 'fov: 50'),
  )
  const undo = call(['apply', ...patch], 0, JSON.stringify(updated.undo)).value
  assert.equal(undo.nextRevision, expected)
  assert.equal(await readFile(file, 'utf8'), raw)
})
