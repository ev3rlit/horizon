import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { parse, stringify } from 'yaml'
import {
  add,
  algebra,
  and,
  bounds,
  compileGame,
  compileGameResult,
  component,
  compose,
  cue,
  deadline,
  decreased,
  duration,
  emit,
  ensure,
  entity,
  equals,
  event,
  fail,
  game,
  gameTick,
  guard,
  increment,
  local,
  microseconds,
  payload,
  primitive,
  ref,
  related,
  relation,
  rule,
  seconds,
  set,
  targeted,
  wait,
  when,
  withValue,
  type Effect,
  type Output,
  type Result,
} from '../packages/engine/src/composition'
import {
  ability,
  affords,
  cooldown,
  damage,
  ready,
  remainingTicks,
  spend,
} from '../packages/engine/src/gameplay'
import { lastSimulationTick } from '../packages/engine/src/chrono/ticks'

function read<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function issue(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}

const energy = ref('Ranger', 'energy')
const next = ref('Ranger', 'readyAt')
const life = ref('North', 'health')
const cost = compose(cooldown(next, duration('250ms')), spend(energy, 3))
function arena(...after: Effect[]) {
  return game(
    entity(
      'Ranger',
      component('energy', 6, bounds(0, 6)),
      component('readyAt', 0),
      when(deadline(next), emit('ready', gameTick())),
      when(targeted(event('rest')), set(energy, 6)),
    ),
    ['North', 'South'].map((id) =>
      entity(
        id,
        component('health', 10),
        component('shield', 0),
        when(targeted(event('shield')), set('shield', payload())),
        rule(
          'strike',
          when(
            targeted(event('strike')),
            ability(
              cost,
              ensure(equals(ref('shield'), 0), 'target.shielded'),
              damage(ref('health'), payload()),
              emit('contact', ref('health')),
              ...after,
            ),
          ),
        ),
        when(decreased(ref('health')), emit('recoil', payload('after'))),
      ),
    ),
  )
}

test('A shared cooldown belongs to the user, including across a target change and a restored branch', () => {
  for (const data of [arena(), JSON.parse(JSON.stringify(arena())), parse(stringify(arena()))]) {
    const plan = compileGame(data)
    const canUse = read(plan.predicate('Ranger', and(affords(energy, 3), ready(next))))
    const remaining = read(plan.formula('Ranger', remainingTicks(next)))
    const run = plan.create()
    assert.equal(read(canUse.evaluate(run)), true)
    assert.equal(read(remaining.evaluate(run)), 0)
    const first = read(run.trySend('strike', 6, 'North'))
    assert.deepEqual(
      first.map((o) => [o.name, o.value]),
      [
        ['recoil', 4],
        ['contact', 4],
      ],
    )
    assert.equal(read(canUse.evaluate(run)), false)
    assert.equal(read(remaining.evaluate(run)), 250_000)
    run.advanceToTick(249_999)
    const checkpoint = run.snapshot()
    assert.equal(read(remaining.evaluate(run)), 1)
    const error = issue(run.trySend('strike', 2, 'South'), 'ability.cooldown')
    assert.equal(error.kind, 'rejection')
    assert.deepEqual(error.context.details, { readyAt: 250000, remainingTicks: 1 })
    assert.equal(error.context.committed, false)
    assert.deepEqual(run.snapshot(), checkpoint)
    const outputs: Output[] = []
    const resumed = plan.restore(JSON.parse(JSON.stringify(checkpoint)), {
      onEmit: (o) => outputs.push(o),
    })
    for (const branch of [run, resumed]) {
      branch.advanceToTick(250_000)
      assert.equal(read(canUse.evaluate(branch)), true)
      read(branch.trySend('strike', 15, 'South'))
      assert.equal(branch.read(ref('South', 'health')), 0)
      assert.equal(branch.read(life), 4)
      assert.equal(branch.read(energy), 0)
      branch.advanceToTick(500_000)
      assert.equal(read(canUse.evaluate(branch)), false)
      assert.equal(read(remaining.evaluate(branch)), 0)
      const shortage = issue(branch.trySend('strike', 1, 'North'), 'ability.resource')
      assert.deepEqual(shortage.context.details, { available: 0, required: 3 })
      assert.equal(branch.nextTick, null)
      read(branch.trySend('rest', 1, 'Ranger'))
      const defeated = issue(branch.trySend('strike', 1, 'South'), 'target.depleted')
      assert.deepEqual(defeated.context.details, { health: 0 })
      assert.equal(branch.read(energy), 6)
      assert.equal(branch.nextTick, null)
    }
    assert.deepEqual(
      outputs.map((o) => [o.name, o.value]),
      [
        ['ready', 250000],
        ['recoil', 0],
        ['contact', 0],
        ['ready', 500000],
      ],
    )
    assert.deepEqual(run.snapshot(), resumed.snapshot())
  }
})

test('Early rejections and late faults unwind the same columns, reactive outputs, listeners and wakeup', () => {
  const plan = compileGame(arena(guard(equals(payload(), 7), fail('emitter.fault'))))
  const events: Output[] = [],
    seen: number[] = []
  const run = plan.create({ onEmit: (o) => events.push(o) })
  for (const member of [energy, next, life]) run.subscribe(member, (v) => seen.push(v))
  const reject = (power: number, code: string) => {
    const before = run.snapshot()
    const error = issue(run.trySend('strike', power, 'North'), code)
    assert.equal(error.kind, code === 'emitter.fault' ? 'failure' : 'rejection')
    assert.equal(error.context.committed, false)
    assert.deepEqual(run.snapshot(), before)
    assert.equal(run.nextTick, null)
    assert.deepEqual(events, [])
    assert.deepEqual(seen, [])
  }
  run.send('shield', 1, 'North')
  reject(6, 'target.shielded')
  run.send('shield', 0, 'North')
  reject(-2, 'ability.damage')
  reject(0, 'ability.damage')
  reject(7, 'emitter.fault')
  run.send('strike', 4, 'North')
  assert.deepEqual(
    seen.sort((a, b) => a - b),
    [3, 6, 250000],
  )
  assert.equal(events.length, 2)
  run.advanceTo(2)
  assert.equal(events.filter((o) => o.name === 'ready').length, 1)
  const replay = read(
    plan.replay({
      through: 2,
      inputs: [
        cue(seconds(0), 'shield', 1, 'North'),
        cue(seconds(0), 'strike', 6, 'North'),
        cue(seconds(0), 'shield', 0, 'North'),
        cue(seconds(0), 'strike', -2, 'North'),
        cue(seconds(0), 'strike', 0, 'North'),
        cue(seconds(0), 'strike', 7, 'North'),
        cue(seconds(0), 'strike', 4, 'North'),
      ],
    }),
  )
  const frames = [...replay]
  assert.deepEqual(frames.at(-1)?.state.values, run.inspect().values)
  assert.deepEqual(
    frames.flatMap((f) => f.outputs),
    events,
  )
  assert.deepEqual(
    frames.flatMap((f) => f.diagnostics.map((d) => d.code)),
    ['target.shielded', 'ability.damage', 'ability.damage', 'emitter.fault'],
  )
})

test('A gate can spend a variable amount from a related account. A malformed cost or delay never becomes a free action', () => {
  const account = related('account', 'credits')
  const plan = compileGame(
    game(
      entity('Ada', component('credits', 0.75)),
      entity(
        'Gate',
        relation('account', 'Ada'),
        component('readyAt', 0),
        component('visitors', 0),
        when(
          targeted(event('enter')),
          ability(
            spend(account, payload()),
            cooldown(ref('readyAt'), microseconds(1)),
            increment('visitors', 1),
          ),
        ),
        when(
          event('broken'),
          ability(spend(account, 0.25), cooldown(ref('readyAt'), microseconds(0.1))),
        ),
      ),
    ),
  )
  const run = plan.create()
  const credit = ref('Ada', 'credits')
  for (const amount of [-1, 0])
    assert.deepEqual(issue(run.trySend('enter', amount, 'Gate'), 'ability.cost').context.details, {
      required: amount,
    })
  issue(run.trySend('broken'), 'ability.duration')
  assert.equal(run.read(credit), 0.75)
  run.advanceToTick(lastSimulationTick - 1)
  run.send('enter', 0.25, 'Gate')
  assert.equal(run.read(ref('Gate', 'readyAt')), lastSimulationTick)
  run.advanceToTick(lastSimulationTick)
  run.send('enter', 0.5, 'Gate')
  assert.equal(run.read(credit), 0)
  assert.equal(run.read(ref('Gate', 'visitors')), 2)
  assert.equal(run.read(ref('Gate', 'readyAt')), lastSimulationTick + 1)
})

test('The compiler sees ordinary effect paths, reads, writes and unsupported work in a composed ability', () => {
  const plan = compileGame(arena())
  const entry = plan.graph.rules.find((r) => r.id === 'North#strike')!
  assert.deepEqual(entry.writes.slice().sort(), ['North.health', 'Ranger.energy', 'Ranger.readyAt'])
  assert.ok(entry.reads.includes('$time'))
  assert.ok(entry.reads.includes('North.shield'))
  assert.ok(entry.failures.some((f) => f.code === 'ability.cooldown'))
  const changed = arena(wait(seconds(1)))
  const rejected = issue(compileGameResult(changed), 'atomic.unsupported')
  assert.deepEqual(rejected.path.slice(0, 4), ['entities', 1, 'rules', 1])
  const parts = compose(spend(energy, 1), damage(life, 1))
  assert.deepEqual(
    ability(parts, emit('label', add(1, life))),
    ability(...parts, emit('label', add(1, life))),
  )
})

test('An ability quotes each variable amount once and preserves gate order and shadowing', () => {
  const calls: [string, number][] = []
  const quote = primitive({
    id: 'archer.quote',
    version: 1,
    parameters: ['amount'],
    options: z.enum(['cost', 'damage']),
    bind: (label) => (amount) => {
      calls.push([label, amount])
      return amount
    },
  })
  const barrel = ref('ammo')
  const target = ref('health')
  const price = local('cost')
  const power = local('damage')
  const program = game(
    entity(
      'Tower',
      component('ammo', 9),
      component('health', 5),
      when(
        event('use'),
        withValue(
          price,
          payload(),
          withValue(
            power,
            payload(),
            ability(
              spend(barrel, quote('cost', price)),
              damage(target, quote('damage', power)),
              emit('receipt', add(price, power)),
            ),
          ),
        ),
      ),
    ),
  )
  const plan = compileGame(parse(stringify(program, { aliasDuplicateObjects: false })), {
    algebra: algebra(quote),
  })
  const run = plan.create()
  assert.equal(calls.length, 0)
  const stats = () => [run.read(ref('Tower', 'ammo')), run.read(ref('Tower', 'health'))]
  assert.equal(run.send('use', 3)[0].value, 6)
  assert.deepEqual(calls.splice(0), [
    ['cost', 3],
    ['damage', 3],
  ])
  assert.deepEqual(stats(), [6, 2])
  assert.deepEqual(issue(run.trySend('use', 7), 'ability.resource').context.details, {
    available: 6,
    required: 7,
  })
  assert.deepEqual(calls.splice(0), [['cost', 7]])
  assert.deepEqual(issue(run.trySend('use', -1), 'ability.cost').context.details, { required: -1 })
  assert.deepEqual(calls.splice(0), [['cost', -1]])
  assert.equal(run.send('use', 2)[0].value, 4)
  assert.deepEqual(calls.splice(0), [
    ['cost', 2],
    ['damage', 2],
  ])
  assert.deepEqual(stats(), [4, 0])
  issue(run.trySend('use', 1), 'target.depleted')
  assert.deepEqual(calls.splice(0), [['cost', 1]])
  assert.deepEqual(stats(), [4, 0])
  assert.equal(plan.graph.operations.length, 2)
  assert.equal(
    read(plan.failurePaths()).rules[0].unhandled.filter((x) => x.code === 'operation.contract').length,
    2,
  )
})
