import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { cameraAt, defineWorld, FlyCamera, frameIndex } from '../../../src/engine/index.js'
import { bookmark, bookmarks, frames, override, world } from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
const pass = 'packages/cli/examples/starter.world.json'
const base = defineWorld(JSON.parse(readFileSync(root + pass, 'utf8')))
const view = bookmark('summit', '정상', frames(72), {
  eye: [10, 7, 9],
  target: [0, 4, -5],
  fov: 54,
  reference: 'tower',
})
const saved = world(base.name, base, bookmarks(view))
const append = ['compose', 'bookmark', '-f', pass, '--with', '-']
test('declare a view from an exact continuous sample and compose a world with a real bookmark section', () => {
  const t = 3.026
  const result = processRun([
    'create',
    'bookmark',
    'snow',
    '--label',
    '설원',
    '-f',
    pass,
    '--at',
    '3026ms',
    '--reference',
    'peak',
    '--pass-through',
  ])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  const mark = bookmark('snow', '설원', frames(frameIndex(t)), {
    ...cameraAt(base.camera, t),
    reference: 'peak',
  })
  assert.deepEqual(JSON.parse(result.stdout), mark)
  const combined = cli([...append, '--read-only'], 0, result.stdout).value
  assert.deepEqual(combined, world(base.name, base, bookmarks(mark)))
  const selected = cli(['inspect', 'bookmark', 'snow', '--stdin'], 0, stringify(combined)).value
  assert.deepEqual(selected.pose, new FlyCamera(mark).pose())
  assert.equal(selected.frame, 73)
  const copy = cli(
    ['create', 'bookmark', 'second', '--stdin', '--bookmark', 'snow'],
    0,
    JSON.stringify(combined),
  ).value
  assert.deepEqual(copy, bookmark('second', 'second', frames(73), selected.pose))
})

test('a pose file can be reused without touching the source, including ordered lists and empty selections', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'pass.yaml'),
    raw = stringify(saved)
  await writeFile(path, raw)
  const pose: Pick<typeof view, 'eye' | 'target' | 'fov'> = {
    eye: [9, 3, 7],
    target: [1, 2, 3],
    fov: 36,
  }
  const from = ['-f', 'pass.yaml']
  const made = call(
    ['create', 'bookmark', 'ledge', ...from, '--frame', '42', '--pose', '-'],
    0,
    JSON.stringify(pose),
  ).value
  assert.deepEqual(made, bookmark('ledge', 'ledge', frames(42), pose))
  const next = bookmark('lake', '호수', frames(47), cameraAt(base.camera, 5))
  const command = ['compose', 'bookmark', ...from, '--with', '-']
  const linked = call(command, 0, stringify([made, next])).value
  assert.deepEqual(linked, world(base.name, saved, override(bookmarks(view, made, next))))
  assert.deepEqual(call(command, 0, '[]').value, saved)
  assert.deepEqual(cli(append, 0, '[]').value, base)
  assert.equal(await readFile(path, 'utf8'), raw)
})

test('world-level constraints point to the added bookmark, with no imaginary file for an authored ID', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'pass.yaml'), stringify(saved))
  for (const [item, field] of [
    [view, 'id'],
    [{ ...view, id: 'high', frame: 721 }, 'frame'],
    [{ ...view, id: 'low', target: view.eye }, 'target'],
  ] as const) {
    const extra = stringify([{ ...view, id: 'middle' }, item], { aliasDuplicateObjects: false })
    const result = call(['compose', 'bookmark', '-f', 'pass.yaml', '--with', '-'], 1, extra)
    const site = result.locations.find((item: { source: unknown[] }) => item.source.at(-1) === field)
    assert.ok(site, JSON.stringify(result))
    assert.equal(site.file, '-')
    assert.deepEqual(site.source, [1, field])
    assert.deepEqual(site.path, ['bookmarks', 2, field])
  }
  const duplicate = call(['create', 'bookmark', 'summit', '-f', 'pass.yaml'], 1)
  assert.equal(duplicate.locations, undefined)
  assert.deepEqual(duplicate.error.path, ['bookmarks', 1, 'id'])
  const invalid = call(
    ['create', 'bookmark', 'invalid', '-f', 'pass.yaml', '--pose', '-'],
    1,
    JSON.stringify({ eye: view.eye, target: view.eye, fov: 35 }),
  )
  assert.deepEqual(invalid.locations[0].source, ['target'])
  assert.equal(invalid.locations[0].file, '-')
  const two = ['create', 'bookmark', 'new', '--pose', '-']
  assert.equal(call([...two, '--stdin'], 1).error.code, 'input.conflict')
  assert.equal(
    call([...two, '--bookmark', 'summit', '-f', 'absent.json'], 1).error.code,
    'input.conflict',
  )
  assert.equal(
    cli(
      ['compose', 'bookmark', '--world', '01-boreal', '--project', 'examples/studio', '--with', '-'],
      1,
      JSON.stringify({ ...view, id: 'east-guard' }),
    ).locations[0].source.at(-1),
    'id',
  )
})
