import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { openModelSession, solidVolume } from '../packages/engine/src/modeling/index.js'
import { value, problem } from './support/operation.js'

test('model sessions pin changes per generation, reject stale edits, undo with a new revision and release Execution', () => {
  const raw = armorSource()
  const session = value(openModelSession(raw))
  const other = value(openModelSession(raw, undefined, 2))
  const start = session.read()
  const update = { document: 'armor', revision: 0, call: 'plate', field: 'width', value: 8 }
  assert.equal(problem(session.undo(0)).code, 'model.noUndo')
  assert.equal(problem(session.edit({ ...update, value: -1 })).code, 'schema.invalid')
  assert.equal(
    problem(session.edit({ ...update, call: 'border', field: 'distance', value: 2.8 })).code,
    'model.collapsedFace',
  )
  assert.equal(session.read(), start)
  const changed = value(session.edit(update))
  assert.equal(changed.plan.revision, 1)
  assert.equal(solidVolume(changed.parts[1].solid), 192)
  assert.equal(problem(session.edit(update)).code, 'model.stale')
  assert.equal(problem(session.undo(0)).code, 'model.stale')
  const restored = value(session.undo(1))
  assert.deepEqual(restored.parts, start.parts)
  assert.equal(restored.plan.revision, 2)
  assert.deepEqual(value(session.undo(2)).parts, changed.parts)
  assert.equal(other.read().plan.revision, 0)
  assert.equal(solidVolume(other.read().parts[1].solid), 240)
  other.dispose()
  assert.equal(problem(other.edit(update)).code, 'execution.closed')
  session.dispose()
})
