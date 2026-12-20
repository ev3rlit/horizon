import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  atRevision,
  batch,
  changes,
  component,
  emit,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  message,
  multiply,
  payload,
  seconds,
  sequence,
  targeted,
  values,
  wait,
  when,
} from '../../../src/engine/composition/index.js'
import { project, pin } from './sessions.js'

const stock = component('Stock', { type: 'integer', min: 0, max: 10 })
const units = field('units', integerInput(1, 10))
function depot(id: string, initial: number) {
  return entity(
    id,
    stock,
    values(stock, initial),
    when(
      targeted(event('ship', units)),
      sequence(
        increment('Stock', multiply(-1, payload(units))),
        emit('Shipped', payload(units)),
        wait(seconds(1)),
        emit('Delivered', payload(units)),
      ),
    ),
    when(targeted(event('receive', units)), increment('Stock', payload(units))),
  )
}
function move(revision: number, units: number) {
  return JSON.stringify(
    changes(
      atRevision(revision),
      batch(message('ship', { units }, 'East'), message('receive', { units }, 'West')),
    ),
  )
}

test('guarded edits use the structural revision after reopen, and publish only committed effects', async (t) => {
  const { dir, call, session, content } = await project(t)
  await writeFile(join(dir, 'game.yaml'), JSON.stringify(game(depot('East', 6), depot('West', 9))))
  const created = call(['create', 'session', 'summit', '-f', 'game.yaml']).value
  const step = ['step', 'session', 'summit', '--at']
  const start = call([...step, '0.5s', ...pin(created.revision)]).value
  assert.notEqual(created.generation, start.generation)
  assert.equal(start.structureRevision, 1)
  const before = await content()
  const edit = ['changes', ...session, '--stdin']
  const apply = ['apply', ...edit, ...pin(start.revision)]
  const full = call(apply, 1, move(start.structureRevision, 4))
  assert.equal(full.error.code, 'field.range')
  assert.equal(full.observed.applied, false)
  assert.equal(await content(), before)
  const input = move(start.structureRevision, 1)
  const plan = call(['plan', ...edit, '--read-only'], 0, input).value
  assert.equal(await content(), before)
  const done = call(apply, 0, input).value
  assert.deepEqual(done, { ...plan, applied: true })
  assert.deepEqual(done.state.values, { 'East.Stock': 5, 'West.Stock': 10 })
  assert.equal(done.structureRevision, 2)
  assert.equal(done.structureRevision, done.edit.generation)
  const saved = await content()
  assert.equal(call(['inspect', 'session', 'summit']).value.structureRevision, 2)
  const stale = call(['apply', ...edit, ...pin(done.revision)], 1, input)
  assert.equal(stale.error.code, 'ecs.staleRevision')
  assert.deepEqual(stale.locations[0].source, [0, 'revision'])
  assert.equal(await content(), saved)
  const after = call([...step, '1.5s', ...pin(done.revision)]).value
  assert.equal(after.structureRevision, 2)
  const events = call(['watch', 'events', ...session]).value.events.map(
    (e: { event: string }) => e.event,
  )
  assert.deepEqual(
    events.filter((e: string) => /^(entity|output)\./.test(e)),
    ['output.Shipped', 'output.Delivered'],
  )
})
