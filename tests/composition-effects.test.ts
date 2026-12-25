import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  entity,
  game,
  component,
  when,
  event,
  sequence,
  emit,
  set,
  ref,
  increment,
  boost,
  seconds,
  payload,
  effect,
  stack,
  refresh,
  replace,
  ownedBy,
  cancel,
  dispel,
  immuneWhen,
  recover,
  onError,
  above,
  despawn,
  spawn,
  atomic,
  compileGameResult,
  parallel,
  type EffectChange,
  type Output,
} from '../packages/engine/src/composition'

const speed = ref('Cart', 'speed')
const cart = entity(
  'Cart',
  component('speed', 10),
  component('protected', 0),
  when(event('clean'), dispel('speed', 'mud')),
  when(event('pave'), set('protected', 1)),
  when(event('adjust'), increment('speed', payload())),
)
function wheel(id: string) {
  return entity(
    id,
    when(
      event('track'),
      recover(
        immuneWhen(
          above(ref('Cart', 'protected'), 0),
          effect('mud', boost(speed, payload(), seconds(3)), stack(2), ownedBy('source')),
        ),
        onError('effect.immune', emit('skid')),
      ),
    ),
    when(event('remove'), cancel(speed, 'mud')),
    when(
      event('lubricate'),
      effect('oil', boost(speed, payload(), seconds(2)), refresh(), ownedBy('target')),
    ),
    when(event('assist'), effect('tug', boost(speed, payload(), seconds(1)), replace())),
  )
}
const plan = compileGame(game(cart, wheel('Left'), wheel('Right')))

test('Stack limits evict the oldest layer. Each expiry preserves edits to the base value', () => {
  const changes: EffectChange[] = []
  const sim = plan.create({ onEffect: (e) => changes.push(e) })
  const value = sim.reader(speed)
  for (const [t, amount] of [
    [0, -1],
    [1, -2],
    [2, -3],
  ]) {
    sim.advanceTo(t)
    sim.send('track', amount, 'Left')
  }
  assert.equal(value(), 5)
  sim.send('adjust', 1)
  assert.equal(sim.inspect().next, 4)
  sim.advanceTo(4)
  assert.equal(value(), 8)
  sim.advanceTo(5)
  assert.equal(value(), 11)
  assert.deepEqual(
    changes.map((e) => [e.kind, e.time, e.amount]),
    [
      ['apply', 0, -1],
      ['apply', 1, -2],
      ['evict', 2, -1],
      ['apply', 2, -3],
      ['expire', 4, -2],
      ['expire', 5, -3],
    ],
  )
})

test('Source cancellation and dispelling the whole group are distinct, immunity is a recoverable rejection', () => {
  const sim = plan.create()
  sim.send('track', -1, 'Left')
  sim.send('track', -3, 'Right')
  sim.send('remove', 1, 'Left')
  assert.equal(sim.read(speed), 7)
  sim.send('clean')
  assert.equal(sim.read(speed), 10)
  sim.send('pave')
  assert.deepEqual(
    sim.send('track', 5, 'Right').map((o) => o.name),
    ['skid'],
  )
  assert.equal(sim.inspect().next, null)
  assert.equal(sim.read(speed), 10)
})

test('Refreshing retains magnitude and restarts time. Replacement takes the new magnitude and source', () => {
  const sim = plan.create()
  sim.send('lubricate', 3, 'Left')
  sim.send('assist', 2, 'Right')
  sim.advanceTo(0.5)
  sim.send('lubricate', 9, 'Right')
  sim.send('assist', 5, 'Left')
  assert.equal(sim.read(speed), 18)
  assert.equal(sim.inspect().next, 1.5)
  sim.advanceTo(1.5)
  assert.equal(sim.read(speed), 13)
  sim.advanceTo(2.5)
  assert.equal(sim.read(speed), 10)
})

test('Removing the owner expires only source-owned boosts. A reused ID cannot cancel a previous lifetime', () => {
  const edits: EffectChange[] = []
  const sim = plan.create({ onEffect: (e) => edits.push(e) })
  sim.send('track', -2, 'Left')
  sim.send('lubricate', 4, 'Left')
  assert.equal(sim.edit(despawn('Left'), spawn(wheel('Left'))).ok, true)
  assert.equal(sim.read(speed), 14)
  assert.equal(sim.inspect().boosts[0].owner, 'Cart')
  assert.equal(edits[2].kind, 'ownerRemoved')
  sim.advanceTo(2)
  assert.equal(sim.read(speed), 10)
  assert.deepEqual(
    edits.map((e) => e.kind),
    ['apply', 'apply', 'ownerRemoved', 'expire'],
  )
})

test('Policy conflicts and indirect modifier removal from atomic declarations fail at compile time', () => {
  const invalid = compileGameResult(
    game(
      entity(
        'C',
        component('x', 1),
        when(
          event('go'),
          effect('m', boost('x', 1, seconds(1)), stack(2)),
          effect('m', boost('x', 3, seconds(1)), refresh()),
        ),
      ),
    ),
  )
  if (invalid.ok) assert.fail()
  assert.equal(invalid.error.code, 'effect.conflict')
  const error = compileGameResult(
    game(entity('C', component('x', 1), when(event('go'), atomic(dispel('x', 'm'))))),
  )
  if (error.ok) assert.fail()
  assert.equal(error.error.code, 'atomic.unsupported')
})

test('A numerical failure during commit leaves all edits, modifiers and emissions of that stage unpublished', () => {
  const changes: EffectChange[] = [],
    outputs: Output[] = []
  const sim = compileGame(
    game(
      entity(
        'Meter',
        component('x', 0),
        component('limit', Number.MAX_VALUE),
        when(
          event('burst'),
          sequence(
            emit('before'),
            parallel(
              set('x', 9),
              boost('x', 2, seconds(1)),
              emit('never'),
              increment('limit', Number.MAX_VALUE),
            ),
          ),
        ),
      ),
    ),
  ).create({ onEffect: (e) => changes.push(e), onEmit: (e) => outputs.push(e) })
  const before = sim.inspect()
  assert.ok(!sim.trySend('burst').ok)
  assert.deepEqual(sim.inspect(), before)
  assert.deepEqual(changes, [])
  assert.deepEqual(
    outputs.map((e) => e.name),
    ['before'],
  )
})
