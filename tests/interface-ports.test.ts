import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileInterface,
  type InterfaceOwner,
  type InterfaceAccess,
} from '../packages/engine/src/interface/ports'
import { judgeGoal } from '../packages/engine/src/interface/goals'

const definition = {
  target: 'Scout',
  clock: 'battle',
  version: 1,
  fields: {
    hp: { meaning: 'health', unit: 'hp' },
    max: { meaning: 'health', unit: 'hp' },
  },
  goal: { id: 'recover', fields: ['hp', 'max'], ratio: ['hp', 'max'] },
  actions: { heal: { min: 1, max: 2, effects: ['increase'] } },
} as const
const plan = compileInterface(definition)
const ownerAccess = { subject: 'Ada', revision: 1, fields: ['hp', 'max'], actions: ['heal'] }
function source() {
  let commit = 0
  let count = 0
  let policy: InterfaceAccess = ownerAccess
  const owner: InterfaceOwner = {
    run: 'server',
    generation: 1,
    reads: ['Scout.max', 'Scout.hp'],
    stamp: () => ({ commit, timeUs: 0 }),
    read: (key) => (key === 'hp' ? 80 : 100),
    condition: () => true,
    access: () => policy,
    act: () => {
      count++
      return true
    },
  }
  return {
    owner,
    writes: () => count,
    advance: () => commit++,
    restrict: () => {
      policy = { subject: 'Bo', revision: 2, fields: [], actions: [] }
    },
  }
}

test('P0-A · reject incompatible declarations or predicate reads with specific paths', () => {
  const saved = JSON.parse(JSON.stringify(plan.definition))
  assert.deepEqual(compileInterface(saved).definition, definition)
  const { owner } = source()
  assert.throws(() => plan.open({ ...owner, reads: ['Scout.hp', 'Hidden.balance'] }), /goal.fields/)
  for (const [field, value] of Object.entries({
    unit: 'percent',
    meaning: 'mana',
    clock: 'real',
    generation: 2,
    target: 'Medic',
  })) {
    const next = structuredClone(saved)
    next.fields.max[field] = value
    assert.throws(
      () => compileInterface(next).open(owner),
      ['meaning', 'unit'].includes(field) ? /goal.ratio.1/ : new RegExp('fields.max.' + field),
    )
  }
  saved.goal.fields.push('absent')
  assert.throws(() => compileInterface(saved), /goal.fields.2/)
})

test('P0-A · a restored owner cannot serve or act under the old identity', () => {
  const { owner, writes } = source()
  const port = plan.open(owner)
  owner.generation++
  assert.throws(port.observe, /generation/)
  assert.throws(() => port.invoke('input', 'heal', 1), /generation/)
  owner.generation--
  owner.access = () => {
    owner.run = 'replacement'
    return ownerAccess
  }
  assert.throws(() => port.invoke('input', 'heal', 1), /run/)
  assert.equal(writes(), 0)
})

test('P0-B · a write between field reads invalidates the whole ratio, including the cached presentation', () => {
  const { owner, advance } = source()
  const port = plan.open(owner)
  const before = port.observe()
  const read = owner.read
  owner.read = (id) => {
    if (id === 'max') advance()
    return read(id)
  }
  const interrupted = port.observe()
  assert.equal(interrupted.condition, null)
  assert.deepEqual(interrupted.values, {})
  owner.read = read
  advance()
  const after = port.observe()
  assert.equal(after.condition, true)
  assert.equal(judgeGoal('maintain', [before, interrupted, after], 0, true), 'unknown')
  port.close()
  assert.throws(port.observe, /interface.closed/)
})

test('P0-C · reject malformed arguments, deduplicate reentrant inputs and drop run-local state on close', () => {
  const { owner, writes } = source()
  const port = plan.open(owner)
  const act = owner.act
  owner.act = (id, n) => {
    assert.equal(port.invoke('one', id, n), false)
    return act(id, n)
  }
  for (const n of [NaN, 0, 1.5, 3]) assert.equal(port.invoke('one', 'heal', n), false)
  assert.equal(port.invoke('one', 'heal', 1), true)
  assert.equal(port.invoke('one', 'heal', 2), false)
  assert.equal(writes(), 1)
  port.subscribe(() => {})
  port.close()
  assert.equal(port.invoke('two', 'heal', 1), false)
  assert.equal(port.stats().subscriptions + port.stats().inputs, 0)
})

test('P0-D · a permission change during a read or notification never forwards the previous projection', () => {
  const { owner, advance, restrict } = source()
  const port = plan.open(owner)
  port.subscribe((s) => {
    if (s.commit) {
      restrict()
      throw Error('bad observer')
    }
  })
  const views: ReturnType<typeof port.observe>[] = []
  const stop = port.subscribe((s) => views.push(s))
  advance()
  port.refresh()
  assert.equal(port.stats().deliveryFailures, 1)
  assert.deepEqual(views[1].values, {})
  assert.equal(views[1].condition, null)
  assert.equal(views[1].goal, undefined)
  assert.equal(port.invoke('write', 'heal', 1), false)
  stop()
  port.refresh()
  assert.equal(views.length, 2)
  const second = source()
  second.owner.condition = () => {
    second.restrict()
    return true
  }
  const view = plan.open(second.owner).observe()
  assert.equal(view.subject, 'Bo')
  assert.equal(view.condition, null)
  assert.deepEqual(view.values, {})
})

test('P0-B/D · missing reads and predicate errors are not denials or public diagnostics', () => {
  const { owner } = source()
  const port = plan.open(owner)
  const read = owner.read
  const fail = (): never => {
    throw Error('private record')
  }
  owner.read = fail
  const missing = port.observe()
  assert.deepEqual(missing.values, {})
  assert.equal(missing.condition, null)
  assert.equal(port.stats().evaluations, 0)
  owner.read = read
  owner.condition = fail
  const unknown = port.observe()
  assert.equal(unknown.condition, null)
  assert.doesNotMatch(JSON.stringify(unknown), /private record/)
  owner.condition = () => false
  assert.equal(port.observe().condition, false)
  assert.equal(port.stats().commitEvaluations, 2)
  port.close()
})
