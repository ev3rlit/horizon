import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { above, compileGame, gameTime } from '../../../src/engine/composition/index.js'
import { cli, expedition, root } from './process.js'
import { project } from './sessions.js'

const source = 'works/expedition.yaml'
const plan = compileGame(parse(readFileSync(root + source, 'utf8')))
const edge = plan.graph.rules.find(({ trigger }) => trigger.kind === 'below')!

test('explain distinguishes dependencies that wake a rising edge from values read for the emitted payload', () => {
  assert.deepEqual(edge.watches, ['Scout.warmth'])
  assert.deepEqual(new Set(edge.reads), new Set(['Scout.warmth', 'Scout.speed']))
  for (const path of [source, expedition]) {
    const subject = ['-f', path, '--read-only']
    assert.deepEqual(cli(['explain', 'rule', edge.id, ...subject]).value, edge)
    const rows = cli(['get', 'rules', ...subject]).value.items
    assert.deepEqual(
      rows.map((row: { watches?: string[] }) => row.watches),
      [undefined, ['Scout.warmth'], undefined],
    )
    assert.ok(!('watches' in cli(['export', 'rule', edge.id, ...subject]).value))
  }
})
test('session rule queries keep compiler metadata separate from inputs, clock and player state', async (t) => {
  const { call, create, session, content } = await project(t)
  call(create)
  const before = await content()
  const info = call(['explain', 'rule', edge.id, ...session]).value
  assert.ok(info.session)
  const { session: _, ...row } = info
  assert.deepEqual(row, edge)
  const list = call(['get', 'rules', ...session, '--offset', '1', '--limit', '1']).value
  assert.deepEqual(list.items[0].watches, edge.watches)
  assert.equal(list.matched, 3)
  const time = call(
    ['query', 'formula', 'Scout', ...session, '--expression', '-'],
    0,
    JSON.stringify(gameTime()),
  ).value
  assert.deepEqual(time.reads, ['$time'])
  assert.equal(time.value, 5)
  assert.equal(time.time, time.value)
  assert.equal(await content(), before)
})
test('time predicates on a checkpoint see the requested simulation tick and keep the original snapshot intact', async (t) => {
  const { call, dir } = await project(t)
  const snapshot = JSON.stringify(call(['create', 'snapshot', '-f', 'game.yaml', '--at', '5s']).value)
  await writeFile(join(dir, 'five.json'), snapshot)
  const predicate = JSON.stringify(above(gameTime(), 5))
  for (const [at, matched] of [
    ['5s', 0],
    ['5000001us', 1],
  ] as const) {
    const from = ['-f', 'five.json', '--at', at]
    const condition = call(
      ['query', 'predicate', 'Scout', ...from, '--expression', '-'],
      0,
      predicate,
    ).value
    assert.equal(condition.value, matched === 1)
    assert.deepEqual(condition.reads, ['$time'])
    const selected = call(['get', 'entities', ...from, '--predicate', '-'], 0, predicate).value
    assert.equal(selected.matched, matched)
    assert.equal(selected.time, condition.time)
  }
  assert.equal(readFileSync(join(dir, 'five.json'), 'utf8'), snapshot)
})
