import test from 'node:test'
import assert from 'node:assert/strict'
import {
  game,
  entity,
  when,
  component,
  event,
  every,
  after,
  emit,
  increment,
  parallel,
  sequence,
  boost,
  seconds,
  compileGame,
  ref,
  rule,
  effect,
  stack,
  refresh,
  ownedBy,
  restoreGame,
  despawn,
  spawn,
  wait,
  guard,
  above,
  type Snapshot,
} from '../packages/engine/src/composition'
const fuel = ref('Depot', 'fuel')
const plan = compileGame(
  game(
    entity(
      'Depot',
      component('fuel', 0),
      component('rate', 1),
      rule(
        'fill',
        when(
          event('load'),
          sequence(
            parallel(after(seconds(2), increment('fuel', 2)), after(seconds(3), increment('fuel', 3))),
            emit('arrived'),
          ),
        ),
      ),
      rule('check', when(every(seconds(5)), emit('beep'))),
      rule('pressurize', when(event('boost'), effect('jet', boost('rate', 1, seconds(5)), stack(1)))),
    ),
  ),
)
type Mutation = [string, (s: Snapshot) => void, string]
const corrupt: Mutation[] = [
  [
    'swapped branch numbers',
    (s) =>
      s.flow.nodes.forEach((n) => {
        if (n.kind === 'branch') n.index = 1 - n.index
      }),
    'flow',
  ],
  [
    'moved wait between sibling branches',
    (s) => (s.flow.waits[0].recovery = s.flow.waits[1].recovery),
    'flow',
  ],
  ['dropped recovery binding', (s) => delete s.flow.waits[0].recovery, 'flow'],
  ['duplicate wake-up', (s) => s.flow.waits.push(s.flow.waits[0]), 'flow'],
  ['an unrelated owner', (s) => (s.flow.waits[0].owner = s.timers[0].rule), 'flow'],
  [
    'suspended payload changed inside the same call',
    (s) =>
      s.flow.nodes.forEach((n) => {
        if (n.kind === 'parallel') {
          assert.ok(typeof n.payload === 'number')
          n.payload++
        }
      }),
    'flow',
  ],
  ['wake after the entire duration', (s) => (s.flow.waits[0].due = 10e6), 'flow'],
  ['wake before the first possible start', (s) => (s.flow.waits[0].due = 1e6), 'flow'],
  ['misaligned repeating timer', (s) => (s.timers[0].due = 5250000), 'timers'],
  ['timer before first due', (s) => (s.timers[0].due = 1234567), 'timers'],
  [
    'a timer cannot create this effect',
    (s) => (s.modifiers[0].layers[0].rule = s.timers[0].rule),
    'modifiers',
  ],
  ['modified pulse curve', (s) => (s.modifiers[0].layers[0].pulse = true), 'modifiers'],
  ['altered duration', (s) => s.modifiers[0].layers[0].end--, 'modifiers'],
  ['changed effect target', (s) => (s.modifiers[0].slot = 1 - s.modifiers[0].slot), 'modifiers'],
  [
    'stack past declared limit',
    (s) => s.modifiers[0].layers.push(s.modifiers[0].layers[0]),
    'modifiers',
  ],
  ['unknown policy', (s) => (s.modifiers[0].layers[0].id = 'other'), 'modifiers'],
  [
    'missing target-owned emitter in the initial graph',
    (s) =>
      Object.assign(s.modifiers[0].layers[0], { source: 'Cart', rule: 'Cart#jet', targetOwned: true }),
    'modifiers',
  ],
  [
    'random stream on a non-random action',
    (s) => s.streams.push({ rule: s.timers[0].rule, state: 0 }),
    'streams',
  ],
]
for (const [label, mutate, field] of corrupt)
  test('Invalid checkpoint leaves live timers and listeners intact: ' + label, () => {
    const log: string[] = [],
      observed: number[] = []
    const run = plan.create({ onEmit: (o) => log.push(o.name) })
    run.send('load')
    run.send('boost')
    run.advanceTo(0.5)
    const before = run.snapshot()
    run.subscribe(fuel, (x) => observed.push(x))
    const data = structuredClone(before)
    mutate(data)
    const result = run.rollback(data)
    assert.ok(!result.ok)
    assert.equal(result.error.phase, 'validation')
    assert.equal(result.error.path[0], field)
    assert.deepEqual(run.snapshot(), before)
    assert.throws(() => plan.restore(data))
    run.advanceTo(6)
    assert.deepEqual(log, ['arrived', 'beep'])
    assert.deepEqual(observed, [2, 5])
  })
test('Legitimate joins can share two waits and a refresh can come from a different owner and duration', () => {
  const strength = ref('Panel', 'level')
  const source = (name: string, duration: number) =>
    entity(
      name,
      when(
        event('boost'),
        effect('power', boost(strength, 3, seconds(duration)), refresh(), ownedBy('target')),
      ),
    )
  const p = compileGame(
    game(
      entity(
        'Panel',
        component('level', 0),
        when(
          event('run'),
          sequence(guard(above(1, 0), wait(seconds(1)), wait(seconds(1))), emit('both')),
        ),
      ),
      source('Cell', 2),
      source('Grid', 5),
    ),
  )
  const a = p.create()
  a.send('run')
  a.send('boost', 1, 'Cell')
  a.advanceTo(0.25)
  a.send('boost', 1, 'Grid')
  const log: string[] = []
  const b = p.restore(a.snapshot(), { onEmit: (o) => log.push(o.name) })
  b.advanceTo(1)
  assert.deepEqual(log, ['both'])
  assert.ok(b.edit(despawn('Cell'), spawn(entity('Cell', component('unused', 1)))).ok)
  const c = restoreGame(b.snapshot())
  c.advanceTo(5)
  assert.equal(c.read(strength), 3)
  c.advanceTo(5.25)
  assert.equal(c.read(strength), 0)
})
