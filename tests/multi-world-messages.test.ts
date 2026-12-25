import assert from 'node:assert/strict'
import test from 'node:test'
import {
  field,
  integerInput,
  reject,
  component,
  emit,
  entity,
  equals,
  event,
  game,
  guard,
  increment,
  payload,
  ref,
  set,
  when,
  targeted,
} from '../packages/engine/src/composition'
import { compileWorlds, compileWorldsResult } from '../packages/engine/src/worlds'

const equipment = {
  version: 1,
  definitions: [
    {
      id: 'preview',
      game: game(
        entity(
          'Knight',
          component('seen', 0),
          when(event('try'), emit('request', payload())),
          when(event('ack'), set('seen', payload())),
        ),
      ),
    },
    {
      id: 'battle',
      capacity: 2,
      game: game(
        entity(
          'Knight',
          component('helm', 0),
          component('owns', 1),
          when(event('sell'), set('owns', 0)),
          when(
            targeted(event('equip')),
            guard(equals(ref('owns'), 0), emit('refused', payload())),
            guard(equals(ref('owns'), 1), set('helm', payload()), emit('equipped', payload())),
          ),
        ),
      ),
    },
  ],
  routes: [
    {
      id: 'request',
      from: 'preview',
      to: 'battle',
      output: 'request',
      event: 'equip',
      target: 'Knight',
      min: 1,
      max: 3,
      integer: true,
    },
    { id: 'reply', from: 'battle', to: 'preview', output: 'equipped', event: 'ack' },
  ],
}
const helm = ref('Knight', 'helm')
const seen = ref('Knight', 'seen')
function setup() {
  const live = compileWorlds(equipment).create()
  const battle = live.instantiate('battle', 'play'),
    preview = live.instantiate('preview', 'menu')
  live.start(battle)
  live.start(preview)
  const events: string[] = []
  live.subscribe(battle, (o) => events.push(o.output.name))
  return { live, battle, preview, events }
}
test('Message Isolation Test: only declared outputs cross the barrier to an authorized living target', () => {
  const { live, battle, preview, events } = setup()
  live.pause(battle)
  const initial = live.snapshot(battle)
  live.post(preview, 'try', 2)
  live.advance(1)
  assert.deepEqual(live.snapshot(battle), initial)
  assert.throws(() => live.connect('request', battle, preview), /world.permission/)
  assert.throws(() => live.connect('oops', preview, battle), /world.permission/)
  const request = live.connect('request', preview, battle)
  live.connect('reply', battle, preview)
  assert.throws(() => live.connect('reply', battle, preview), /world.duplicate/)
  assert.throws(() => live.post(preview, 'try', { bad: 1 }))
  live.post(preview, 'try', 2)
  live.advance(1)
  assert.equal(live.inspect(battle).pending, 1)
  assert.equal(live.read(battle, helm), 0)
  live.resume(battle)
  live.advance(1)
  assert.deepEqual(events, ['equipped'])
  assert.equal(live.read(battle, helm), 2)
  assert.equal(live.read(preview, seen), 0)
  live.advance(1)
  assert.equal(live.read(preview, seen), 2)
  live.disconnect(request)
  live.post(preview, 'try', 3)
  live.advance(1)
  assert.equal(live.inspect(battle).pending, 0)
  live.close()
  assert.equal(live.stats().connections, 0)
})

test('queued ownership is rechecked after resume, and closing the preview cannot deliver to a new generation', () => {
  for (const sell of [true, false]) {
    const { live, battle, preview, events } = setup()
    live.connect('request', preview, battle)
    live.connect('reply', battle, preview)
    live.pause(battle)
    if (sell) live.post(battle, 'sell')
    live.post(preview, 'try', 3)
    live.advance(1)
    live.dispose(preview)
    const fresh = live.instantiate('preview', 'menu')
    live.start(fresh)
    live.resume(battle)
    live.advance(1)
    live.advance(1)
    assert.equal(live.stats().connections, 0)
    assert.deepEqual(events, sell ? ['refused'] : ['equipped'])
    assert.equal(live.read(battle, helm), sell ? 0 : 3)
    assert.equal(live.read(fresh, seen), 0)
    live.close()
  }
})

test('out-of-range and overflow deliveries are reported once without undoing sender commits', () => {
  const { live, battle, preview, events } = setup()
  live.connect('request', preview, battle)
  live.pause(battle)
  for (const v of [4, 2.5, 2, 1, 3]) live.post(preview, 'try', v)
  live.advance(1)
  assert.equal(live.inspect(battle).pending, 2)
  assert.equal(live.inspect(preview).steps, 60)
  assert.deepEqual(
    live.diagnostics().map((d) => d.code),
    ['world.payload', 'world.payload', 'world.capacity'],
  )
  for (const issue of live.diagnostics()) {
    assert.equal(issue.context.committed, true)
    assert.equal(issue.context.to, 'play')
    assert.equal(issue.context.route, 'request')
  }
  live.resume(battle)
  live.advance(1)
  assert.deepEqual(events, ['equipped', 'equipped'])
  assert.equal(live.read(battle, helm), 1)
  live.close()
})

test('same-time senders use stable scheduling order and cyclic routes advance only one hop per call', () => {
  const gameLoop = game(
    entity(
      'Bell',
      component('count', 0),
      when(event('ring'), increment('count', 1), emit('echo', payload())),
    ),
  )
  const project = compileWorlds({
    version: 1,
    definitions: [{ id: 'bell', game: gameLoop }],
    routes: [{ id: 'again', from: 'bell', to: 'bell', output: 'echo', event: 'ring', scale: 2 }],
  })
  const live = project.create()
  const [b, a, c] = ['B', 'A', 'C'].map((id) => live.instantiate('bell', id))
  for (const h of live.list()) live.start(h)
  live.connect('again', b, c)
  live.connect('again', a, c)
  live.connect('again', c, a)
  live.post(b, 'ring', 2)
  live.post(a, 'ring', 1)
  live.advance(1)
  assert.deepEqual(
    live.snapshot(c).inbox.map((row) => row.value),
    [2, 4],
  )
  live.advance(1)
  assert.deepEqual(
    live.snapshot(a).inbox.map((row) => row.value),
    [4, 8],
  )
  assert.equal(live.read(c, ref('Bell', 'count')), 2)
  assert.equal(live.read(a, ref('Bell', 'count')), 1)
  live.close()
})

test('invalid route definitions fail with the exact source path', () => {
  for (const key of ['from', 'to', 'output', 'target', 'event']) {
    const result = compileWorldsResult({
      ...equipment,
      routes: [{ ...equipment.routes[0], [key]: 'missing' }],
    })
    if (result.ok) assert.fail(key)
    assert.deepEqual(result.error.path, ['routes', 0, key])
  }
})

test('a typed unit conversion validates before delivery and a rejected request cannot starve the next one', () => {
  const plan = compileWorlds({
    ...equipment,
    definitions: [
      equipment.definitions[0],
      {
        id: 'target',
        game: game(
          entity(
            'Meter',
            component('samples', 0),
            when(
              event('measure', field('mm', integerInput(0, 2000))),
              guard(equals(payload('mm'), 1000), reject('meter.closed')),
              increment('samples', payload('mm')),
            ),
          ),
        ),
      },
    ],
    routes: [
      {
        id: 'convert',
        from: 'preview',
        output: 'request',
        to: 'target',
        event: 'measure',
        field: 'mm',
        scale: 1000,
      },
    ],
  })
  const live = plan.create()
  const a = live.instantiate('preview', 'A')
  const b = live.instantiate('target', 'B')
  live.connect('convert', a, b)
  live.start(a)
  live.start(b)
  for (const value of [2.5, 1, 1.5]) live.post(a, 'try', value)
  live.advance(1)
  assert.equal(live.inspect(b).pending, 2)
  assert.deepEqual(live.advance(1), [])
  assert.deepEqual(
    live.diagnostics().map((d) => d.code),
    ['input.field', 'meter.closed'],
  )
  assert.equal(live.read(b, ref('Meter', 'samples')), 1500)
  live.close()
})
