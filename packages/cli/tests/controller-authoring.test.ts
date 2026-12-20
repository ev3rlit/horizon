import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  space,
  point,
  controller,
  obstacles,
  enclosure,
  post,
  block,
  removeObstacle,
  replaceObstacle,
  slide,
  stop,
  compileController,
} from '../../../src/engine/physics/index.js'
import { quantity, convert } from '../../../src/engine/units/index.js'
import { project } from './sessions.js'
import { cli, root } from './process.js'

const deck = space('Deck', 'm')
const at = (x: number, z: number) => point(deck, x, z)
const fittings = obstacles(
  block('screen', at(2, 1), at(2, 4)),
  post('drum', at(1, 3), quantity('m', 0.45)),
)
const shift = obstacles(
  enclosure('rail', at(0, 0), at(8, 6)),
  fittings,
  removeObstacle('drum'),
  replaceObstacle(block('screen', at(3, 1), at(3, 5))),
)
const visitor = controller('Visitor', deck, convert(quantity('cm', 25), 'm'), slide(4), shift)
const cross = { from: at(1, 2), to: at(5, 4) }
const radius = convert(quantity('cm', 25), 'm')
const create = [
  'create',
  'controller',
  'Visitor',
  '--space',
  'Deck',
  '--unit',
  'm',
  '--radius',
  'disc.json',
]
const edit = ['compose', 'controller', '-f', 'deck.json']
const obstacle = ['create', 'obstacle', 'screen']
const group = ['compose', 'obstacle-group', '-f', 'items.json']
const body = (value: unknown) => stringify(value, { aliasDuplicateObjects: false })
function inputs(dir: string) {
  return async (file: string, value: unknown) => writeFile(join(dir, file), JSON.stringify(value))
}
test('build a deck from points, measured posts and nested edits, then check the complete YAML example', async (t) => {
  const { dir, call } = await project(t)
  const save = inputs(dir)
  const point = (x: number, z: number) =>
    call(['create', 'point', 'Deck', '--unit', 'm', '--x', String(x), '--z', String(z)]).value
  await save('start.json', point(1, 2))
  assert.deepEqual(
    call(['create', 'move-query', '--from', 'start.json', '--to', '-'], 0, body(point(5, 4))).value,
    cross,
  )
  await save('min.json', at(2, 1))
  const screen = call(
    [...obstacle, '--shape', 'block', '--min', 'min.json', '--max', '-'],
    0,
    body(at(2, 4)),
  ).value
  await save('center.json', at(1, 3))
  const drum = call(
    ['create', 'obstacle', 'drum', '--shape', 'post', '--center', 'center.json', '--radius', '-'],
    0,
    body(quantity('m', 0.45)),
  ).value
  const parts = call(['create', 'obstacle-group', '--with', '-'], 0, body([screen, drum])).value
  assert.deepEqual(parts, fittings)
  await save('min.json', at(0, 0))
  const rail = call(
    ['create', 'obstacle', 'rail', '--shape', 'enclosure', '--min', 'min.json', '--max', '-'],
    0,
    body(at(8, 6)),
  ).value
  await save('items.json', obstacles(rail))
  const added = call([...group, '--with', '-'], 0, body(parts)).value
  await save('items.json', added)
  const removed = call([...group, '--remove', 'drum']).value
  await save('items.json', removed)
  const updated = call([...group, '--replace', '-'], 0, body(block('screen', at(3, 1), at(3, 5)))).value
  assert.deepEqual(updated, shift)
  await save('disc.json', radius)
  const built = call([...create, '--limit', '4', '--with', '-'], 0, body(updated)).value
  assert.deepEqual(built, visitor)
  assert.deepEqual(
    built,
    parse(await readFile(root + 'packages/cli/examples/deck.controller.yaml', 'utf8')),
  )
})
test('append, replace, remove and change response or radius without rewriting the source', async (t) => {
  const { dir, call } = await project(t)
  const save = inputs(dir)
  await save('deck.json', visitor)
  await save('disc.json', radius)
  const extra = post('tin', at(6, 3), quantity('m', 0.1))
  const plus = call([...edit, '--with', '-'], 0, body(extra)).value
  assert.deepEqual(plus, controller('Visitor', deck, radius, slide(4), shift, extra))
  const wall = block('screen', at(4, 1), at(4, 5))
  const replaced = call([...edit, '--replace', '-'], 0, body(wall)).value
  assert.deepEqual(replaced, controller('Visitor', deck, radius, slide(4), shift, replaceObstacle(wall)))
  const clear = call([...edit, '--remove', 'screen']).value
  assert.deepEqual(
    compileController(clear).obstacles.map((o) => o.id),
    ['rail'],
  )
  const halt = call([...edit, '--response', 'stop']).value
  assert.deepEqual(halt, controller('Visitor', deck, radius, stop(), shift))
  assert.deepEqual(call([...edit, '--response', 'slide', '--limit', '1']).value.response, slide(1))
  assert.deepEqual(
    call([...edit, '--radius', '-'], 0, body(quantity('m', 0.4))).value.radius,
    quantity('m', 0.4),
  )
  assert.deepEqual(call(create).value, controller('Visitor', deck, radius, slide()))
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'deck.json'), 'utf8')), visitor)
})
test('resolve a bad replacement, append index, unit mismatch and impossible clearance to the original operands', async (t) => {
  const { dir, call } = await project(t)
  const save = inputs(dir)
  await save('deck.json', visitor)
  await save('disc.json', quantity('s', 1))
  await save('walls.json', shift)
  const badRadius = call([...create, '--with', 'walls.json'], 1)
  assert.equal(badRadius.error.code, 'unit.mismatch')
  assert.equal(badRadius.locations[0].file, 'disc.json')
  assert.deepEqual(badRadius.locations[0].source, ['unit'])
  const wrong = call([...edit, '--replace', '-'], 1, body(block('screen', at(3, 2), at(2, 4))))
  assert.equal(wrong.error.code, 'controller.bounds')
  assert.deepEqual(wrong.locations[0].source, ['max', 'x'])
  const conflict = call(
    [...edit, '--with', '-'],
    1,
    body([post('lamp', at(1, 1), quantity('m', 1)), enclosure('far', at(10, 0), at(13, 6))]),
  )
  assert.equal(conflict.error.code, 'controller.clearance')
  assert.deepEqual(conflict.locations[0].source, [1, 'min', 'x'])
  const broad = call([...edit, '--radius', '-'], 1, body(quantity('m', 3.5)))
  assert.equal(broad.error.code, 'controller.clearance')
  assert.equal(broad.locations[0].file, 'deck.json')
  assert.equal(call([...edit, '--remove', 'gone'], 1).locations, undefined)
})
test('reject inconsistent response, shape, edit and input combinations before reading any files', () => {
  for (const invalid of [
    [...create, '--response', 'stop', '--limit', '3'],
    [...obstacle, '--shape', 'block', '--center', 'x.json', '--radius', 'y.json'],
    [...obstacle, '--shape', 'post', '--min', 'min.json', '--max', 'max.json'],
    [...edit, '--with', 'one.json', '--response', 'slide'],
    [...edit, '--limit', '2', '--remove', 'screen'],
    [...create.slice(0, -1), '-', '--with', '-'],
    ['create', 'move-query', '--from', '-', '--to', '-'],
  ])
    assert.match(cli(invalid, 1).error.code, /^input\.(conflict|required)$/)
})
