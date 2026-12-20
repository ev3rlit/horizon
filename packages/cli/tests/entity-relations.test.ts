import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  component,
  compileGame,
  entity,
  game,
  query,
  relation,
  relationType,
  updateLink,
  changes,
  atRevision,
  requireLink,
} from '../../../src/engine/composition/index.js'
import { project, pin } from './sessions.js'
import { cli } from './process.js'

const Student = component('Student', { type: 'tag' })
const Skill = component('Skill', { type: 'tag' })
const learned = relationType('Learned', ['Student'], ['Skill'], {
  inverse: 'students',
  fields: { proficiency: { type: 'number', min: 0, max: 1, default: 0 } },
})
const lessons = game(
  learned,
  entity('Rowan', Student, relation(learned, 'Sailing'), relation(learned, 'Archery')),
  entity('Mira', Student, relation(learned, 'Archery')),
  entity('Ari', Student),
  entity('Sailing', Skill),
  entity('Archery', Skill),
  query('Class', ['Student'], { include: ['Learned'] }),
)
const content = JSON.stringify(lessons)
const from = ['--related-to', 'entity/Rowan', '--relation', 'Learned']
const inverse = ['--related-to', 'Archery', '--relation', 'students']
const get = ['get', 'entities']
const input = (...args: string[]) => cli([...get, '--stdin', ...args], 0, content).value
test('one-to-many and inverse roles retain engine order and distinguish empty from unknown roles', () => {
  const run = compileGame(lessons).create()
  try {
    assert.deepEqual(
      input(...from).items.map((row: { id: string }) => row.id),
      ['Archery', 'Sailing'],
    )
    const group = input(...inverse)
    assert.deepEqual(
      group.items.map((row: { id: string }) => row.id),
      ['Mira', 'Rowan'],
    )
    assert.deepEqual(
      input('--related-to', 'Archery', '--relation', 'Learned', '--reverse').items,
      group.items,
    )
    assert.deepEqual(input('--related-to', 'Ari', '--relation', 'Learned').items, [])
    const first = input(...from, '--limit', '1', '--include', 'students')
    assert.equal(first.matched, 2)
    assert.deepEqual(first.items, [
      { id: 'Archery', values: {}, relations: { students: run.relations('Archery', 'students') } },
    ])
    assert.deepEqual(
      first.items[0].relations.students.map((e: { from: string }) => e.from),
      ['Mira', 'Rowan'],
    )
  } finally {
    run.dispose()
  }
})
test('named includes, extra projections and accepted link changes survive checkpoint reopening', async (t) => {
  const { dir, call, session } = await project(t)
  await writeFile(join(dir, 'game.yaml'), content)
  const start = call(['create', 'session', 'summit', '-f', 'game.yaml']).value
  const run = compileGame(lessons).create()
  const list = [...get, ...session, '--named', 'Class']
  try {
    const rows = () => run.rows('Class').map((row) => ({ ...row, values: {} }))
    assert.deepEqual(call(list).value.items, rows())
    const edit = changes(
      atRevision(start.structureRevision),
      requireLink('Rowan', 'Learned', 'Archery'),
      updateLink('Rowan', 'Learned', 'Archery', { proficiency: 0.7 }),
    )
    assert.equal(run.edit(edit).ok, true)
    call(['apply', 'changes', ...session, '--stdin', ...pin(start.revision)], 0, JSON.stringify(edit))
    const after = call([...list, '--include', 'Learned,students']).value
    assert.deepEqual(
      after.items,
      rows().map((row) => ({ ...row, relations: { ...row.relations, students: [] } })),
    )
    assert.deepEqual(
      after.items.map((row: { relations: { Learned: { fields: { proficiency: number } }[] } }) =>
        row.relations.Learned.map((link) => link.fields.proficiency),
      ),
      [[], [0], [0.7, 0]],
    )
    assert.deepEqual(
      call([...get, ...session, '--query', '-'], 0, JSON.stringify(after.query)).value,
      after,
    )
    const history = call(['watch', 'events', ...session, '--filter', 'entity.*']).value.events
    assert.equal(history.length, 1)
    assert.equal(history[0].event, 'entity.updateLink')
    assert.equal(history[0].data.to, 'Archery')
  } finally {
    run.dispose()
  }
})
test('role errors locate query operands even when no placements match', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'game.yaml'), content)
  for (const [query, source] of [
    [{ with: ['Skill', 'Student'], include: ['Learned', 'missing'] }, ['include', 1]],
    [{ related: { entity: 'Rowan', relation: 'missing' } }, ['related', 'relation']],
  ] as const) {
    const failed = call([...get, '--query', '-', '-f', 'game.yaml'], 1, JSON.stringify(query))
    assert.equal(failed.error.code, 'query.relation')
    assert.deepEqual(failed.locations[0].source, source)
  }
})
