import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  entity,
  game,
  when,
  event,
  recover,
  onError,
  sequence,
  parallel,
  guard,
  equals,
  reject,
  fail,
  reason,
  detail,
  reported,
  emit,
  wait,
  seconds,
  despawn,
  restoreGameResult,
  type Snapshot,
  type Effect,
  type Output,
  type Result,
} from '../packages/engine/src/composition'

type Node = Snapshot['flow']['nodes'][number]
function find<T extends Node['kind']>(s: Snapshot, kind: T, index = 0): Extract<Node, { kind: T }> {
  const node = s.flow.nodes.filter((item) => item.kind === kind)[index]
  assert.ok(node, kind)
  return node as Extract<Node, { kind: T }>
}
function caught(s: Snapshot) {
  const c = find(s, 'catch')
  assert.ok(c.cause)
  return c.cause
}
function invalid(result: Result<unknown>) {
  assert.ok(!result.ok, 'a checkpoint cannot resume on this route')
  assert.equal(result.error.code, 'runtime.continuation')
  assert.equal(result.error.phase, 'validation')
  assert.equal(result.error.path[0], 'flow')
}
const first = reason('gate.locked', detail('key', 42))
const coming = (name: string) => sequence(wait(seconds(1)), emit(name, reported('key')))
const lock = (action: Effect) =>
  compileGame(game(entity('Crate'), entity('Door', when(event('open'), action))))
const gate = lock(
  recover(
    reject(first),
    onError({ code: first.code, kind: 'rejection' }, coming('rejected')),
    onError(first, coming('failed')),
    onError('gate.frozen', coming('ice')),
  ),
)
const mutations: [string, (s: Snapshot) => void][] = [
  [
    'a code for a different handler',
    (s) => {
      caught(s).code = 'gate.frozen'
    },
  ],
  [
    'a code with no handler',
    (s) => {
      caught(s).code = 'door.broken'
    },
  ],
  [
    'the code matches but the error kind does not',
    (s) => {
      caught(s).kind = 'failure'
    },
  ],
  [
    'an invariant never enters a handler',
    (s) => {
      caught(s).kind = 'invariant'
    },
  ],
  [
    'skip the first matching selector',
    (s) => {
      find(s, 'next').path[3] = 1
    },
  ],
  [
    'select a handler for a different code',
    (s) => {
      find(s, 'next').path[3] = 2
    },
  ],
  [
    'resume a handler inside its protected scope',
    (s) => {
      const node = find(s, 'catch')
      delete node.cause
      node.path = ['effects', 0]
    },
  ],
  [
    'strip the catch and both links without leaving an unreachable node',
    (s) => {
      delete find(s, 'next').recovery
      s.flow.nodes.shift()
      s.flow.waits[0].done--
      delete s.flow.waits[0].recovery
    },
  ],
]
for (const [label, change] of mutations)
  test('Restoration rejects ' + label + ' before changing a live run', () => {
    const values: Output[] = []
    const run = gate.create({ onEmit: (o) => values.push(o) })
    run.send('open')
    const before = run.snapshot()
    const data = structuredClone(before)
    change(data)
    invalid(restoreGameResult(data))
    invalid(gate.tryRestore(data))
    invalid(run.rollback(data))
    assert.deepEqual(run.snapshot(), before)
    run.advanceTo(1)
    assert.deepEqual(
      values.map((o) => [o.name, o.value]),
      [['rejected', 42]],
    )
  })

test('A direct wait in a handler can only use the duration and error of that arm', () => {
  const plan = lock(
    sequence(
      recover(
        reject(first),
        onError(first, wait(seconds(0.25))),
        onError('gate.frozen', wait(seconds(0.5))),
      ),
      emit('done'),
    ),
  )
  const run = plan.create()
  run.send('open')
  const saved = run.snapshot()
  assert.equal(saved.flow.nodes.length, 2)
  const switched = structuredClone(saved)
  caught(switched).code = 'gate.frozen'
  invalid(plan.tryRestore(switched))
  const delayed = structuredClone(saved)
  delayed.flow.waits[0].due = 500000
  invalid(plan.tryRestore(delayed))
  const branch = plan.restore(saved)
  branch.advanceTo(0.25)
  assert.equal(branch.inspect().waiting, 0)
})

test('A suspended protected body cannot be rebound to an error handler', () => {
  const plan = lock(
    recover(sequence(wait(seconds(1)), reject(first)), onError(first, coming('rejected'))),
  )
  const run = plan.create()
  run.send('open')
  const altered = structuredClone(run.snapshot())
  const node = find(altered, 'catch')
  delete node.path
  node.cause = {
    kind: 'rejection',
    code: first.code,
    phase: 'runtime',
    path: [],
    context: { details: { key: 2 } },
  }
  invalid(plan.tryRestore(altered))
})

test('A staged parallel group must retain its entire chain of recovery scopes', () => {
  const plan = lock(
    recover(
      reject(first),
      onError(
        first,
        parallel(
          wait(seconds(1)),
          recover(
            fail('key.missing'),
            onError('key.missing', sequence(wait(seconds(2)), emit('notify', reported('key', -1)))),
          ),
        ),
      ),
    ),
  )
  const run = plan.create()
  run.send('open')
  const saved = run.snapshot()
  const original = structuredClone(saved)
  caught(original).code = 'key.missing'
  invalid(plan.tryRestore(original))
  const inner = structuredClone(saved)
  const last = find(inner, 'catch', 1)
  assert.ok(last.cause)
  last.cause.code = first.code
  invalid(plan.tryRestore(inner))
  const valid = plan.restore(saved)
  assert.ok(valid.edit(despawn('Crate')).ok)
  const moved = valid.snapshot()
  const values: Output[] = []
  const restored = restoreGameResult(JSON.parse(JSON.stringify(moved)), {
    onEmit: (o) => values.push(o),
  })
  assert.ok(restored.ok)
  restored.value.advanceTo(2)
  assert.deepEqual(
    values.map((o) => [o.name, o.value]),
    [['notify', -1]],
  )
})

test('The same handler code can own distinct, valid direct waits, shared joins and nested final stages', () => {
  const pair = (n: number) =>
    recover(
      reject(first),
      onError(
        first,
        guard(equals(reported('key'), 42), wait(seconds(n)), sequence(emit('go'), wait(seconds(n + 1)))),
      ),
    )
  const plan = lock(sequence(guard(equals(1, 1), pair(1), pair(2)), emit('pass')))
  const run = plan.create()
  run.send('open')
  assert.equal(run.inspect().waiting, 4)
  for (let tick = 1; tick <= 3; tick++) {
    const actual: Output[] = []
    const branch = plan.restore(JSON.parse(JSON.stringify(run.snapshot())), {
      onEmit: (o) => actual.push(o),
    })
    branch.advanceTo(tick)
    assert.deepEqual(
      actual.map((o) => o.name),
      tick === 3 ? ['pass'] : [],
    )
    run.advanceTo(tick)
    assert.deepEqual(branch.snapshot(), run.snapshot())
  }
})
