import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  component,
  entity,
  when,
  event,
  ref,
  atLeast,
  above,
  below,
  divide,
  guard,
  increment,
  emit,
  sequence,
  atomic,
  reject,
  fail,
  set,
  err,
  issue,
  type EngineIssue,
  type Output,
} from '../packages/engine/src/composition'
import { compileDomain, domain, command } from '../packages/engine/src/domains'
import {
  behavior,
  consider,
  selector,
  perform,
  onRejection,
  compileBehavior,
  compileBehaviorResult,
} from '../packages/engine/src/ai'
import { impact, health, heat, shield } from '../works/impact'

const auto = behavior(
  'Beacon',
  selector(
    consider(atLeast(ref('heat'), 2), perform('cool')),
    onRejection(perform('fire'), 'target.shielded', perform('shield')),
  ),
)
test('One decision per tick reuses the player commands, with an explicit alternative only after a clean rejection', () => {
  for (const ir of [auto, JSON.parse(JSON.stringify(auto)), parse(stringify(auto))]) {
    const plan = compileBehavior(ir, impact)
    assert.ok(Object.isFrozen(plan.ir.root))
    assert.deepEqual(plan.reads, ['Beacon.heat'])
    assert.deepEqual(plan.commands, ['cool', 'fire', 'shield'])
    const log: Output[] = [],
      errors: EngineIssue[] = []
    const { run } = impact.create({ onEmit: (o) => log.push(o), onError: (e) => errors.push(e) })
    const bot = plan.connect(run)
    const recorded: string[] = []
    for (const [i, action] of ['shield', 'fire', 'fire', 'cool', 'fire', 'fire'].entries()) {
      run.advanceTo(i)
      const decision = bot.step()
      assert.ok(decision.ok)
      assert.equal(decision.value.receipt.command, action)
      assert.equal(decision.value.checks[0].matched, i === 3)
      assert.equal(decision.value.receipt.presentation.length, action === 'fire' ? 2 : 0)
      recorded.push(...decision.value.attempts.map((a) => a.command))
      if (i === 0) {
        assert.equal(decision.value.attempts[0].error?.code, 'target.shielded')
        assert.equal(run.read(health), 100)
        assert.equal(run.read(shield), 0)
        assert.equal(log.length, 0)
      }
    }
    assert.deepEqual(recorded, ['fire', 'shield', 'fire', 'fire', 'cool', 'fire', 'fire'])
    assert.deepEqual(
      log.map((o) => [o.time, o.value]),
      [
        [1, 75],
        [2, 50],
        [4, 25],
        [5, 0],
      ],
    )
    assert.deepEqual(
      errors.map((e) => e.code),
      ['target.shielded'],
    )
    const again: Output[] = []
    const manual = impact.create({ onEmit: (o) => again.push(o) })
    for (const [i, command] of recorded.entries()) {
      manual.run.advanceTo(Math.max(0, i - 1))
      manual.act(command)
    }
    assert.deepEqual(again, log)
    assert.deepEqual(manual.run.snapshot(), run.snapshot())
    assert.equal(run.read(heat), 2)
  }
})

const rig = compileDomain(
  domain(
    entity(
      'Guard',
      component('energy', 4),
      when(event('rest'), increment('energy', 4), emit('rest')),
      when(event('partial'), sequence(increment('energy', -2), reject('path.blocked'))),
      when(event('safe'), atomic(sequence(increment('energy', -2), reject('path.blocked')))),
      when(event('fail'), fail('path.blocked')),
      when(event('broken'), fail('tool.offline')),
      when(event('pay'), set('energy', 1), emit('charge')),
      when(event('locked'), guard(above(1, 0), reject('path.blocked'))),
    ),
    ['rest', 'partial', 'safe', 'fail', 'broken', 'pay', 'locked'].map((id) => command(id, id, 'Guard')),
  ),
)
const energy = ref('Guard', 'energy')
const retry = (id: string, alt = 'rest', code = 'path.blocked') =>
  behavior('Guard', onRejection(perform(id), code, perform(alt)))

test('Committed changes, errors of another kind, cancellations and uncertain host failures never substitute another command', () => {
  for (const [id, value] of [
    ['partial', 2],
    ['safe', 8],
    ['fail', 4],
    ['locked', 8],
  ] as const) {
    const { run } = rig.create()
    const result = compileBehavior(retry(id), rig).connect(run).step()
    assert.equal(result.ok, id === 'safe' || id === 'locked')
    assert.equal(run.read(energy), value)
    if (!result.ok) assert.equal(result.error.code, 'path.blocked')
  }
  for (const error of [
    issue('path.blocked', { kind: 'rejection' }),
    issue('path.blocked', { kind: 'cancelled', context: { committed: false } }),
    issue('path.blocked', { kind: 'invariant', context: { committed: false } }),
    issue('path.blocked', { kind: 'rejection', phase: 'effect', context: { committed: false } }),
  ]) {
    const actions: string[] = []
    const result = compileBehavior(retry('locked'), rig)
      .connect({
        read: () => 0,
        trySend(id) {
          actions.push(id)
          return err(error)
        },
      })
      .step()
    assert.ok(!result.ok)
    assert.deepEqual(actions, ['locked'])
  }
  const { run } = rig.create({
    onEmit() {
      throw Error('device offline')
    },
  })
  const fault = compileBehavior(retry('pay', 'rest', 'delivery.failed'), rig)
    .connect(run)
    .step()
  assert.equal(!fault.ok && fault.error.code, 'delivery.failed')
  assert.equal(run.read(energy), 1)
})

test('A selector skips false conditions but propagates a refusal or predicate error. Failed fallback preserves the original cause', () => {
  const { run } = rig.create()
  for (const [rule, code] of [
    [
      selector(consider(below(ref('energy'), 1), perform('rest')), perform('locked'), perform('rest')),
      'path.blocked',
    ],
    [selector(consider(above(divide(1, ref('energy')), 1), perform('rest'))), 'behavior.idle'],
    [onRejection(perform('locked'), 'path.blocked', perform('broken')), 'tool.offline'],
  ] as const) {
    const r = compileBehavior(behavior('Guard', rule), rig).connect(run).step()
    assert.ok(!r.ok)
    assert.equal(r.error.code, code)
    if (code === 'tool.offline') assert.equal(r.error.cause?.code, 'path.blocked')
    assert.equal(run.read(energy), 4)
  }
  const policy = compileBehavior(
    behavior(
      'Guard',
      selector(consider(above(divide(1, ref('energy')), 1), perform('pay')), perform('rest')),
    ),
    rig,
  )
  const r = policy
    .connect({
      read: () => 0,
      trySend() {
        throw Error('no action permitted')
      },
    })
    .step()
  assert.ok(!r.ok)
  assert.equal(r.error.code, 'math.divideByZero')
  assert.deepEqual(r.error.path, ['root', 'choices', 0, 'condition', 'left'])
})
test('An invalid reference or command is traced back to its authoring location, including unreachable branches', () => {
  for (const [ir, path] of [
    [behavior('Missing', perform('rest')), ['entity']],
    [
      behavior('Guard', selector(perform('rest'), consider(above(ref('health'), 0), perform('pay')))),
      ['root', 'choices', 1, 'condition', 'left'],
    ],
    [retry('safe', 'unknown'), ['root', 'fallback', 'command']],
  ] as const) {
    const r = compileBehaviorResult(ir, rig)
    assert.ok(!r.ok)
    assert.equal(r.error.phase, 'compile')
    assert.deepEqual(r.error.path, path)
  }
})
