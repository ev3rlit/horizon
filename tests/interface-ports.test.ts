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
  const malformed = JSON.parse('{"action":{"toString":"heal"}}')
  assert.equal(port.invoke('one', malformed.action, 1), false)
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

test('P0-D · unsubscribing during a projection prevents the in-flight delivery', () => {
  const { owner, advance } = source()
  const port = plan.open(owner)
  const received: number[] = []
  const stop = port.subscribe((s) => received.push(s.commit))
  const other: number[] = []
  port.subscribe((s) => other.push(s.commit))
  const read = owner.read
  owner.read = (id) => {
    stop()
    return read(id)
  }
  advance()
  port.refresh()
  assert.deepEqual(received, [0])
  assert.deepEqual(other, [0, 1])
  assert.equal(port.stats().subscriptions, 1)
  port.close()
})

test('P0-B · one predicate call per stable commit, with fresh field, stamp and policy checks', (t) => {
  const { owner, advance } = source()
  const { read, stamp, access } = owner
  const calls = { field: 0, stamp: 0, access: 0, predicate: 0 }
  owner.read = (id) => {
    calls.field++
    return read(id)
  }
  owner.stamp = () => {
    calls.stamp++
    return stamp()
  }
  owner.access = () => {
    calls.access++
    return access()
  }
  owner.condition = function (this: InterfaceOwner) {
    calls.predicate++
    return this === owner && stamp().commit > 0
  }
  const port = plan.open(owner)
  t.after(port.close)
  const visits: (boolean | null)[] = []
  port.subscribe((view) => visits.push(view.condition))
  for (let commit = 0; commit < 3; commit++) {
    if (commit) {
      advance()
      port.refresh()
    }
    for (let i = 0; i < 8; i++) assert.equal(port.observe().condition, commit > 0)
    const checks = 18 * (commit + 1)
    assert.deepEqual(calls, { field: checks, stamp: checks, access: checks, predicate: commit + 1 })
    assert.equal(port.stats().evaluations, calls.predicate)
    assert.equal(port.stats().evaluatedCommit, commit)
    assert.equal(port.stats().commitEvaluations, 1)
  }
  assert.deepEqual(visits, [false, true, true])
})

test('P0-A · identical labels cannot share a result across sessions, goals or restored owners', (t) => {
  const { owner } = source()
  let calls = 0
  owner.condition = () => {
    calls++
    return true
  }
  const other = compileInterface({ ...definition, goal: { ...definition.goal, id: 'ready' } })
  const ports = [plan.open(owner), plan.open(owner), other.open(owner)]
  for (const port of ports) {
    t.after(port.close)
    assert.equal(port.observe().condition, true)
    assert.equal(port.observe().condition, true)
  }
  assert.equal(calls, 3)
  assert.equal(ports[2].observe().goal, 'ready')
  owner.generation++
  assert.throws(ports[0].observe, /generation/)
  const restored = plan.open(owner)
  t.after(restored.close)
  assert.equal(restored.observe().generation, 2)
  assert.equal(calls, 4)
  owner.run = 'new'
  assert.throws(restored.observe, /run/)
})

test('P0-D · subject, policy revision and mutable permissions bound even a warm predicate', (t) => {
  const { owner } = source()
  const policy = { ...ownerAccess, fields: [...ownerAccess.fields], actions: ['heal'] }
  owner.access = () => policy
  const port = plan.open(owner)
  t.after(port.close)
  assert.equal(port.observe().subject, 'Ada')
  policy.subject = 'Bo'
  assert.equal(port.observe().subject, 'Bo')
  policy.revision++
  assert.equal(port.observe().revision, 2)
  policy.actions.pop()
  assert.deepEqual(port.observe().actions, {})
  assert.equal(port.stats().evaluations, 4)

  // The first access check must hold detached lists when the owner revokes during a read.
  const read = owner.read
  owner.read = (id) => {
    if (id === 'max') policy.fields.pop()
    return read(id)
  }
  const revoked = port.observe()
  assert.equal(revoked.condition, null)
  assert.deepEqual(revoked.values, {})
  assert.equal(revoked.goal, undefined)
  owner.read = read
  const partial = port.observe()
  assert.deepEqual(partial.values, { hp: 80 })
  assert.equal(partial.condition, null)
  assert.equal(port.stats().evaluations, 4)
  policy.fields.push('max')
  assert.equal(port.observe().condition, true)
  assert.equal(port.stats().evaluations, 5)
})

test('P0-B · changed inputs, clock and predicate invalidate a result and failed reads can recover', (t) => {
  const { owner } = source()
  let hp = 79
  let timeUs = 0
  owner.stamp = () => ({ commit: 1, timeUs })
  owner.read = (id) => (id === 'hp' ? hp : 100)
  owner.condition = () => hp >= 80 && timeUs < 10
  const port = plan.open(owner)
  t.after(port.close)
  assert.equal(port.observe().condition, false)
  hp = 80
  assert.equal(port.observe().condition, true)
  timeUs = 10
  assert.equal(port.observe().condition, false)
  let attempts = 0
  owner.condition = () => {
    if (++attempts === 1) throw new Error('private fault')
    return true
  }
  assert.equal(port.observe().condition, null)
  assert.equal(port.observe().condition, true)
  assert.equal(port.observe().condition, true)
  assert.equal(attempts, 2)
  hp = NaN
  assert.equal(port.observe().condition, null)
  hp = 80
  assert.equal(port.observe().condition, true)
  assert.equal(attempts, 3)
  assert.equal(port.stats().commitEvaluations, 6)
})

test('P0-B · a reused boolean never supplies other fields or outlives a failed final check', (t) => {
  const { owner } = source()
  const equipped = compileInterface({
    ...definition,
    fields: { ...definition.fields, potions: { meaning: 'inventory', unit: 'bottle' } },
  })
  let bottles = 2
  let calls = 0
  let checks = 0
  let interrupt = false
  owner.read = (id) => (id === 'potions' ? bottles : id === 'hp' ? 80 : 100)
  owner.condition = () => {
    calls++
    return true
  }
  owner.access = () => {
    if (++checks % 2 === 0 && interrupt) throw new Error('policy unavailable')
    return { ...ownerAccess, fields: [...ownerAccess.fields, 'potions'] }
  }
  const port = equipped.open(owner)
  t.after(port.close)
  assert.equal(port.observe().values.potions, 2)
  bottles--
  assert.equal(port.observe().values.potions, 1)
  assert.equal(calls, 1)
  interrupt = true
  assert.throws(port.observe, /policy unavailable/)
  interrupt = false
  assert.equal(port.observe().condition, true)
  assert.equal(calls, 2)
})
