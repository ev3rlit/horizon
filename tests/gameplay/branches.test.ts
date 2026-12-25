import assert from 'node:assert/strict'
import test from 'node:test'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  gameplay,
  attributeSet,
  cast,
  contribution,
  type CastStep,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'
const ok = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) assert.fail(JSON.stringify(r))
  return r.value
}
const serial = (data: unknown) => JSON.parse(JSON.stringify(data))
const mod = AbilityRuntime.processor()
const options = { processors: [mod] }
const fork = (mode: 'all' | 'any', ...lengths: number[]): CastStep => ({ op: 'fork', mode, lengths })
const delay = (seconds: number): CastStep => ({
  op: 'wait',
  until: { mode: 'all', conditions: [{ kind: 'delay', seconds }] },
})
const signal = (tag: string): CastStep => ({
  op: 'wait',
  until: { mode: 'any', conditions: [{ kind: 'event', tag }] },
})
const add = (n: number): CastStep => ({ op: 'apply', effect: 'Add.' + n, to: 'owner' })
const factory = (...steps: CastStep[]) =>
  gameplay({
    actors: [{ id: 'Forge', attributes: ['Stock'], grants: ['Make'] }],
    definitions: [
      attributeSet('Stock', { id: 'Tools', base: 0 }),
      ...[1, 10, 100, 1000].map((n) => contribution('Add.' + n, 'Tools', n)),
      cast('Make', {}, ...steps),
    ],
  })
function launch(...steps: CastStep[]) {
  const plan = compileGame(factory(...steps), options)
  const run = plan.create(),
    forge = run.processor(mod).actor('Forge')
  ok(forge.tryActivate(forge.readGrants()[0]))
  return { plan, run, forge }
}
test('nested joins restore only live arms, keep their clocks and enter the common tail once', () => {
  const { plan, run, forge } = launch(
    fork('all', 4, 6),
    delay(1),
    add(1),
    delay(2),
    add(10),
    fork('any', 2, 2),
    signal('Ready'),
    add(1000),
    delay(2),
    add(100),
    add(10),
    add(1000),
  )
  run.advanceTo(1)
  assert.equal(forge.read('Tools'), 1)
  const middle = serial(run.snapshot())
  assert.deepEqual(
    middle.processors[0].state.actors[0].waits.map((w: { cursor: number }) => w.cursor),
    [6, 8, 3],
  )
  const copy = plan.restore(middle),
    manual = plan.restore(middle)
  const fast = manual.processor(mod).actor('Forge')
  ok(fast.send({ tag: 'Ready.First' }))
  assert.equal(fast.read('Tools'), 1011)
  assert.equal(fast.resourcesInUse().scheduled, 1)
  manual.advanceTo(3)
  assert.equal(fast.read('Tools'), 2021)
  manual.dispose()
  for (const sim of [run, copy]) {
    const actor = sim.processor(mod).actor('Forge')
    sim.advanceTo(2)
    assert.equal(actor.read('Tools'), 111)
    assert.equal(actor.resourcesInUse().subscriptions, 0)
    ok(actor.send({ tag: 'Ready.Late' }))
    assert.equal(actor.read('Tools'), 111)
  }
  const joined = plan.restore(serial(run.snapshot()))
  for (const sim of [run, copy, joined]) {
    const actor = sim.processor(mod).actor('Forge')
    sim.advanceTo(3)
    assert.equal(actor.read('Tools'), 1121)
    assert.equal(actor.resourcesInUse().scheduled, 0)
    assert.equal(actor.resourcesInUse().active, 0)
    assert.deepEqual(serial(sim.snapshot()), serial(run.snapshot()))
  }
  for (const sim of [run, copy, joined]) sim.dispose()
})
test('race cancels a whole nested parallel arm, releasing both timers and event listeners', () => {
  const { run, forge, plan } = launch(
    fork('any', 5, 2),
    fork('all', 2, 2),
    delay(1),
    add(1),
    signal('Done'),
    add(10),
    delay(1),
    add(100),
    add(1000),
  )
  const cold = plan.restore(serial(run.snapshot()))
  for (const sim of [run, cold]) {
    const actor = sim.processor(mod).actor('Forge')
    sim.advanceTo(1)
    // A completed contribution is not rewound by a later race winner.
    assert.equal(actor.read('Tools'), 1101)
    ok(actor.send({ tag: 'Done' }))
    assert.equal(actor.read('Tools'), 1101)
    assert.equal(actor.resourcesInUse().subscriptions, 0)
    assert.equal(actor.resourcesInUse().scheduled, 0)
    assert.equal(actor.resourcesInUse().active, 0)
  }
  assert.deepEqual(forge.snapshot().tags, {})
  run.dispose()
  cold.dispose()
})
test('a synchronous winner skips unstarted arms and equal timers break ties by subscription order', () => {
  const ready: CastStep = {
    op: 'wait',
    until: {
      mode: 'any',
      conditions: [{ kind: 'attribute', attribute: 'Tools', comparison: 'AtOrAbove', threshold: 0 }],
    },
  }
  const { plan, run, forge } = launch(
    fork('any', 2, 2, 1),
    delay(5),
    add(1000),
    ready,
    add(1),
    add(100),
    fork('any', 2, 2),
    delay(1),
    add(10),
    delay(1),
    add(100),
    add(1),
  )
  assert.equal(forge.read('Tools'), 1)
  assert.equal(forge.resourcesInUse().scheduled, 2)
  const restored = plan.restore(serial(run.snapshot()))
  for (const sim of [run, restored]) {
    sim.advanceTo(1)
    const actor = sim.processor(mod).actor('Forge')
    assert.equal(actor.read('Tools'), 12)
    assert.equal(actor.resourcesInUse().scheduled, 0)
    assert.equal(actor.resourcesInUse().active, 0)
    sim.dispose()
  }
})
test('restore rejects duplicate, mutually exclusive, incomplete race and sequential cursors', () => {
  const { run, forge } = launch(fork('any', 2, 1), signal('A'), signal('B'), signal('C'), signal('D'))
  const save = serial(run.snapshot())
  for (const cursors of [[1, 1], [1, 2, 3], [1], [1, 3, 4], [0, 3], [1, 9]]) {
    const data = serial(save),
      row = data.processors[0].state.actors[0]
    row.waits = cursors.map((cursor) => ({ ...row.waits[0], cursor }))
    assert.equal(run.rollback(data).ok, false)
    assert.deepEqual(serial(run.snapshot()), save)
  }
  ok(forge.cancel(forge.snapshot().activations[0].handle))
  assert.equal(forge.resourcesInUse().subscriptions, 0)
  run.dispose()
})
test('a fork cannot borrow instructions after its block or a payment made by another arm', () => {
  const bad = (code: string, ...steps: CastStep[]) => {
    const result = compileGameResult(factory(...steps), options)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'gameplay.' + code)
    return result.error.path
  }
  assert.deepEqual(
    bad('InvalidBranch', fork('all', 2, 1), fork('any', 1, 1), add(1), add(1)).slice(-4),
    ['steps', 1, 'lengths', 1],
  )
  bad(
    'UnknownPayment',
    fork('all', 1, 1),
    { op: 'commit', key: 'Coin' },
    { op: 'refund', payment: 'Coin', key: 'Undo' },
  )
  bad('InvalidProgram', fork('all', 0, 1), add(1))
})
