import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createInterfaceHost, type InterfaceSource } from 'everlight-engine/interface'

const grant = { revision: 1, fields: ['hp'], actions: ['heal'], submit: true }
const read = { op: 'read', id: 'unit' }
const run = { op: 'run', id: 'unit', action: 'heal', basis: 'B1', inputId: 'in-1', value: 1 }
function fixture() {
  let id = 0,
    hp = 1,
    writes = 0
  const source: InterfaceSource = {
    id: 'unit',
    definition: {
      target: 'Unit',
      clock: 'world',
      fields: { hp: { unit: 'point', meaning: 'health' } },
      actions: { heal: { min: 1, max: 2, effects: [] } },
      goal: { id: 'live', fields: ['hp'] },
    },
    criterion: { metric: 'hp', minimum: 1, unit: 'point' },
    actions: { heal: { name: 'amount', unit: 'point', effect: 'Heal' } },
    observe(subject) {
      return {
        subject,
        revision: 1,
        clock: 'world',
        run: 'battle',
        generation: 1,
        target: 'Unit',
        commit: 0,
        timeUs: 0,
        values: { hp, hidden: 12 },
        goal: 'live',
        version: 1,
        condition: hp > 0,
        actions: this.definition.actions,
      }
    },
    execute() {
      writes++
      hp++
      return { status: 'applied', delivery: 'delivered', commit: 1, atUs: 0 }
    },
  }
  const host = createInterfaceHost([source], () => 'B' + ++id)
  host.setPolicy('Ada', { unit: grant })
  const a = host.attach('Ada'),
    b = host.attach('Ada')
  return { source, host, a, b, writes: () => writes, change: () => hp-- }
}
function result(r: ReturnType<ReturnType<typeof fixture>['a']['connection']['call']>) {
  assert.ok(r.ok)
  return r.value as { basis: string; values: Record<string, number>; condition: boolean; status: string }
}
function code(r: ReturnType<ReturnType<typeof fixture>['a']['connection']['call']>) {
  assert.equal(r.ok, false)
  assert.deepEqual(r.error.context, {})
  return r.error.code
}

test('P2-B · two readers share only an immutable projection and cannot reuse a failed or changed read', () => {
  const { source, a, b, host, change } = fixture()
  const first = result(a.connection.call(read))
  assert.deepEqual(first.values, { hp: 1 })
  assert(Object.isFrozen(first.values))
  assert.equal(result(b.connection.call(read)), first)
  change()
  const second = result(a.connection.call(read))
  assert.equal(second.condition, false)
  const saved = source.observe
  source.observe = (s) => ({ ...saved.call(source, s), condition: null })
  assert.equal(code(a.connection.call(read)), 'interface.unavailable')
  source.observe = saved
  assert.notEqual(result(b.connection.call(read)).basis, second.basis)
  assert.equal(host.stats().builds[0].count, 3)
  host.close()
  assert.equal(code(a.connection.call(read)), 'interface.denied')
})
test('P2-B · in-flight success, nested failure and old policy cannot cross revocation or ABA', () => {
  const { source, host, a, b } = fixture()
  let clears = 0
  b.connection.onInvalidate(() => clears++)
  const delayed = a.prepare(read)
  const saved = source.observe
  source.observe = () => {
    throw Error('cash=12 internal.inventory')
  }
  const failed = b.prepare(read)
  a.authenticate('Bo')
  a.authenticate('Ada')
  host.setPolicy('Ada', { unit: { ...grant, actions: [], submit: false } })
  assert.equal(clears, 1)
  for (const deliver of [delayed, failed]) {
    const response = deliver()
    assert.equal(code(response), 'interface.stale')
    assert.doesNotMatch(JSON.stringify(response), /cash|inventory|12/)
  }
  source.observe = (s) => {
    host.setPolicy('Ada', {})
    return saved.call(source, s)
  }
  assert.equal(code(a.connection.call(read)), 'interface.stale')
  assert.equal(host.stats().retained, 0)
  assert.equal(code(b.connection.call(read)), 'interface.denied')
})
test('P2-C · reserve before reentry, compare the original body, recheck permission before replay', () => {
  const { host, source, a, b, writes } = fixture()
  const act = source.execute
  const invoke = () => b.connection.call(run)
  const deferred = a.prepare(read)
  source.execute = (...args) => {
    assert.equal(result(invoke()).status, 'accepted')
    return act(...args)
  }
  const applied = invoke()
  assert.equal(result(applied).status, 'applied')
  assert.deepEqual(a.connection.call(run), applied)
  assert.equal(code(deferred()), 'interface.stale')
  assert.equal(code(b.connection.call({ ...run, value: 2 })), 'interface.conflict')
  assert.equal(code(b.connection.call({ ...run, inputId: 'in-2' })), 'interface.stale')
  assert.equal(code(b.connection.call({ ...run, inputId: 'R1' })), 'interface.argument')
  assert.equal(code(host.attach('Ada', true).connection.call(run)), 'interface.denied')
  host.setPolicy('Ada', {})
  assert.equal(code(invoke()), 'interface.denied')
  assert.equal(writes(), 1)
})
test('P2-B · same labels on a replacement owner cannot revive an old connection', () => {
  const old = fixture(),
    next = fixture()
  const deliver = old.a.prepare(read)
  old.host.close()
  assert.equal(code(deliver()), 'interface.stale')
  assert.equal(result(next.a.connection.call(read)).values.hp, 1)
  next.host.setPolicy('Ada', { unit: { ...grant, revision: 2 } })
  assert.equal(code(next.a.connection.call(run)), 'interface.stale')
  assert.equal(code(next.a.connection.call({ ...read, subject: 'Ada' })), 'interface.argument')
  assert.equal(next.writes(), 0)
})

test('P2-B · a changed generation retires the old target even at the same time and commit', () => {
  const { source, host, a, b } = fixture()
  const previous = source.observe
  let generation = 1
  source.observe = (subject) => ({ ...previous.call(source, subject), generation })
  source.stamp = () => ({ run: 'battle', generation, commit: 0, timeUs: 0 })
  const late = a.prepare(read)
  generation++
  assert.equal(code(b.connection.call(read)), 'interface.stale')
  assert.equal(code(late()), 'interface.stale')
  assert.equal(code(b.connection.call(run)), 'interface.denied')
  assert.deepEqual(a.connection.call({ op: 'list' }), { ok: true, value: [] })
  assert.equal(host.stats().retained, 0)
})
