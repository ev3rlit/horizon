import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import { compileController, inspectController } from '../../../src/engine/physics/index.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const deck = 'packages/cli/examples/deck.controller.yaml'
const raw = readFileSync(root + deck, 'utf8')
const document = parseDocument(raw)
const ir = document.toJS()
const from = ['-f', deck]
test('extract surviving declarations in plan order, locate replacements and reuse the remaining geometry', async (t) => {
  const { dir, call } = await project(t)
  const selected = processRun(['get', 'obstacles', ...from, '--read-only', '--pass-through'])
  assert.equal(selected.status, 0, selected.stderr)
  const members = JSON.parse(selected.stdout)
  assert.deepEqual(members, [ir.parts[0].parts[0], ir.parts[0].parts[3].obstacle])
  const item = cli(['export', 'obstacle', 'screen', '--stdin'], 0, raw).value
  assert.deepEqual(item, members[1])
  const pos = cli(['resolve', 'obstacle', 'screen', ...from]).value
  assert.deepEqual(pos.source, ['parts', 0, 'parts', 3, 'obstacle'])
  const node = document.getIn(pos.source, true)
  assert.ok(isMap(node))
  assert.deepEqual(node.range?.slice(0, 2), [pos.start.offset, pos.end.offset])
  assert.deepEqual(node.toJSON(), item)
  await writeFile(join(dir, 'disc.json'), JSON.stringify(ir.radius))
  const flat = call(
    [
      'create',
      'controller',
      'Flat',
      '--space',
      'Deck',
      '--unit',
      'm',
      '--radius',
      'disc.json',
      '--limit',
      '4',
      '--with',
      '-',
    ],
    0,
    selected.stdout,
  ).value
  const geometry = (source: unknown) =>
    inspectController(compileController(source)).obstacles.map((o) => ({ ...o, source: undefined }))
  assert.deepEqual(geometry(flat), geometry(ir))
  const gone = cli(['resolve', 'obstacle', 'drum', ...from], 1)
  assert.equal(gone.error.code, 'controller.obstacle.missing')
  assert.deepEqual(gone.error.path, ['resource', 'id'])
})
test('complete obstacle exports and deletions from an isolated deck with the latest edits applied', async (t) => {
  const { dir, flags, call } = await project(t)
  const opts = ['-f', 'visitor.yaml']
  const file = join(dir, 'visitor.yaml')
  await writeFile(file, raw)
  const names = (words: string[]) => {
    const c = processRun(['complete', ...flags, '--', ...words, ''])
    assert.equal(c.status, 0, c.stderr)
    return c.stdout.trim().split('\n').sort()
  }
  const read = ['export', 'obstacle', ...opts]
  const remove = ['compose', 'controller', ...opts, '--remove']
  assert.deepEqual(names(read), ['rail', 'screen'])
  assert.deepEqual(names(remove), ['rail', 'screen'])
  await writeFile(file, JSON.stringify(call([...remove, 'screen']).value))
  assert.deepEqual(names(remove), ['rail'])
  assert.deepEqual(names(read), ['rail'])
})
