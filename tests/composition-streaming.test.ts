import test from 'node:test'
import assert from 'node:assert/strict'
import {
  after,
  at,
  boost,
  chance,
  compileGame,
  component,
  compose,
  derive,
  emit,
  entity,
  err,
  event,
  every,
  fail,
  game,
  increment,
  issue,
  ok,
  onError,
  P,
  parallel,
  recover,
  ref,
  seconds,
  sequence,
  when,
  type Output,
  type Result,
} from '../packages/engine/src/composition'
import { memoryStore, type SaveStore } from '../packages/engine/src/persistence'
import {
  asset,
  chunk,
  compileStreaming,
  compileStreamingResult,
  grid,
  meters,
  streaming,
  streamingSchema,
} from '../packages/engine/src/streaming'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function failure(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('expected ' + code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  return result.error
}
const beacon = game(
  entity(
    'Post',
    component('height', 2),
    component('count', 0),
    derive('level', ref('height')),
    when(at(seconds(0)), emit('lit')),
    when(every(seconds(1)), increment('count', 1)),
    when(event('raise'), boost('height', 5, seconds(2))),
    when(event('dice'), chance(P(0.55), emit('shimmer'))),
    when(
      event('alarm'),
      recover(
        sequence(
          parallel(after(seconds(1), emit('bell')), after(seconds(2), emit('echo'))),
          fail('light.off'),
        ),
        onError('light.off', emit('done', ref('count'))),
      ),
    ),
  ),
)
const height = ref('Post', 'level')
const trail = streaming(
  'Trail',
  grid(meters(10)),
  chunk('bay', 0, 0, beacon),
  chunk('jetty', 1, 0, beacon),
)
const manifest = compileStreaming(trail)

test('A signed half-open grid selects only declared cells, in declaration order', () => {
  const west = chunk('west', -1, -1, beacon)
  const ir = streaming(
    'Map',
    grid(meters(10), 1),
    compose(chunk('east', 1, 0, beacon), west),
    chunk('here', 0, 0, beacon),
  )
  const plan = compileStreaming(JSON.parse(JSON.stringify(ir)))
  assert.deepEqual(plan.ir, streamingSchema.parse(ir))
  assert.deepEqual(value(plan.select(0, 0)), ['east', 'west', 'here'])
  assert.deepEqual(value(plan.select(-0.01, 0)), ['west', 'here'])
  assert.deepEqual(value(plan.select(-10, -10)), ['west', 'here'])
  assert.deepEqual(value(plan.select(10, 0)), ['east', 'here'])
  assert.deepEqual(value(plan.select(30, 0)), [])
  failure(plan.select(NaN, 0), 'stream.position')
  failure(plan.select(Number.MAX_VALUE, 0), 'stream.position')
  assert.deepEqual(
    failure(compileStreamingResult({ ...ir, chunks: [west, west] }), 'stream.duplicate').path,
    ['chunks', 1, 'id'],
  )
  assert.deepEqual(
    failure(compileStreamingResult({ ...ir, chunks: [west, { ...west, id: 'new' }] }), 'stream.occupied')
      .path,
    ['chunks', 1],
  )
  const broken = game(entity('Lamp', derive('v', ref('Other', 'level'))))
  const invalid = compileStreamingResult(streaming('Map', grid(meters(1)), chunk('home', 0, 0, broken)))
  assert.equal(invalid.ok, false)
  if (!invalid.ok) assert.deepEqual(invalid.error.path.slice(0, 3), ['chunks', 0, 'source'])
})

test('Unload and revisit equals uninterrupted local ticks, modifier lifetime, RNG, continuations and subscriptions', async () => {
  const store = memoryStore(),
    world = manifest.open(store, { seed: 104 })
  const expected: Output[] = []
  const run = compileGame(beacon).create({ seed: 104, onEmit: (o) => expected.push(o) })
  assert.deepEqual(value(await world.focus(0, 0)), {
    active: ['bay'],
    entered: ['bay'],
    resumed: [],
    left: [],
  })
  const old = value(world.get('bay'))
  const seen: number[] = []
  value(old.subscribe(height, (v) => seen.push(v)))
  for (const event of ['raise', 'dice', 'alarm']) {
    run.send(event)
    value(old.send(event))
  }
  value(old.advanceTo(0.75))
  run.advanceTo(0.75)
  const checkpoint = value(old.snapshot())
  assert.deepEqual(checkpoint, run.snapshot())
  assert.deepEqual(value(await world.focus(10, 0)), {
    active: ['jetty'],
    entered: ['jetty'],
    resumed: [],
    left: ['bay'],
  })
  failure(old.read(height), 'stream.stale')
  failure(world.get('bay'), 'stream.inactive')
  assert.deepEqual(world.query('level', 'count'), [{ chunk: 'jetty', entity: 'Post' }])
  value(value(world.get('jetty')).advanceTo(80))
  const returning = value(await world.focus(2, 0))
  assert.deepEqual(returning.resumed, ['bay'])
  failure(old.send('dice'), 'stream.stale')
  const active = value(world.get('bay'))
  assert.deepEqual(value(active.snapshot()), checkpoint)
  for (let i = 0; i < 40; i++) {
    value(active.send('dice'))
    run.send('dice')
  }
  value(active.advanceTo(1.999999))
  run.advanceTo(1.999999)
  assert.equal(value(active.read(height)), 7)
  value(active.advanceTo(2))
  run.advanceTo(2)
  assert.equal(value(active.read(height)), 2)
  assert.deepEqual(seen, [7])
  assert.deepEqual(value(active.snapshot()), run.snapshot())
  const notices = world.drain()
  assert.deepEqual(
    notices.flatMap((e) => (e.chunk === 'bay' && e.kind === 'output' ? [e.output] : [])),
    expected,
  )
  assert.equal(notices.filter((e) => e.kind === 'recovered' && e.error.code === 'light.off').length, 1)
  assert.deepEqual(world.drain(), [])
  value(await world.suspend())
  assert.deepEqual(world.active, [])
  const other = manifest.open(store, { seed: 1 })
  value(await other.focus(2, 0))
  assert.deepEqual(value(value(other.get('bay')).snapshot()), run.snapshot())
  assert.deepEqual(other.drain(), [])
})

test('Only new cells fetch assets, retained listeners survive, and a failed load cannot leave a partial view', async () => {
  const sources: string[] = []
  const ir = streaming(
    'Pages',
    grid(meters(1), 1),
    ...['a', 'b', 'c', 'd'].map((id, x) => chunk(id, x, 0, asset('game_' + id))),
  )
  const plan = compileStreaming(ir)
  const world = plan.open(memoryStore(), {
    load: async (name) => {
      sources.push(name)
      return name === 'game_d' ? err(issue('asset.missing', { phase: 'effect' })) : ok(beacon)
    },
  })
  value(await world.focus(0, 0))
  assert.deepEqual(sources, ['game_a', 'game_b'])
  const b = value(world.get('b'))
  const seen: number[] = []
  value(b.subscribe(height, (v) => seen.push(v)))
  world.drain()
  const error = failure(await world.focus(2, 0), 'asset.missing')
  assert.equal(error.context.chunk, 'd')
  assert.deepEqual(error.path, ['chunks', 3, 'source'])
  assert.deepEqual(world.active, ['a', 'b'])
  assert.deepEqual(world.drain(), [])
  assert.deepEqual(sources, ['game_a', 'game_b', 'game_c', 'game_d'])
  value(await world.focus(1, 0))
  value(await world.focus(1.9, 0))
  value(b.send('raise'))
  assert.deepEqual(seen, [7])
  assert.deepEqual(sources, ['game_a', 'game_b', 'game_c', 'game_d', 'game_c'])
  assert.deepEqual(
    world.drain().map((e) => e.chunk),
    ['c'],
  )
  failure(await plan.open(memoryStore()).focus(0, 0), 'stream.loader')
})

test('A second write can fail after the first checkpoint. A retry keeps both live runs and uses the accepted revision', async () => {
  const backing = memoryStore()
  let blocked = true
  const writes: number[] = []
  const store: SaveStore = {
    read: backing.read,
    write: (key, expected, text) => {
      writes.push(expected)
      if (blocked && key.endsWith('/jetty')) return err(issue('disk.full', { phase: 'effect' }))
      return backing.write(key, expected, text)
    },
  }
  const world = compileStreaming({ ...trail, grid: grid(meters(10), 1) }).open(store)
  value(await world.focus(0, 0))
  const resident = value(world.get('bay'))
  world.drain()
  const error = failure(await world.focus(30, 0), 'disk.full')
  assert.equal(error.context.chunk, 'jetty')
  assert.deepEqual(error.context.saved, ['bay'])
  assert.deepEqual(world.active, ['bay', 'jetty'])
  value(resident.send('raise'))
  assert.deepEqual(world.drain(), [])
  blocked = false
  value(await world.focus(30, 0))
  assert.deepEqual(writes, [0, 0, 1, 0])
  assert.deepEqual(world.active, [])
  assert.deepEqual(value(await world.focus(0, 0)).resumed, ['bay', 'jetty'])
  assert.equal(value(value(world.get('bay')).read(height)), 7)
})

test('No mutation interleaves with a suspended read, cancellation or a live observer', async () => {
  function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }
  const read = deferred()
  const waiting = deferred()
  const store = memoryStore()
  const world = manifest.open({
    ...store,
    async read(key, signal) {
      if (key.endsWith('/jetty')) {
        waiting.resolve()
        await read.promise
      }
      return store.read(key, signal)
    },
  })
  value(await world.focus(0, 0))
  const current = value(world.get('bay'))
  world.drain()
  const abort = new AbortController()
  const moving = world.focus(10, 0, abort.signal)
  await waiting.promise
  failure(await world.focus(-20, 0), 'stream.busy')
  failure(current.send('raise'), 'stream.busy')
  failure(current.advanceTo(10), 'stream.busy')
  assert.equal(value(current.read(height)), 2)
  abort.abort()
  read.resolve()
  assert.equal(failure(await moving, 'save.cancelled').kind, 'cancelled')
  assert.deepEqual(world.drain(), [])
  let pending: Promise<Result<unknown>> | undefined
  value(
    current.subscribe(height, () => {
      pending = world.suspend()
    }),
  )
  value(current.send('raise'))
  assert.ok(pending)
  failure(await pending, 'stream.busy')
  assert.deepEqual(world.active, ['bay'])
})

test('A different program or a corrupt save cannot replace live entities, and a stale writer never overwrites', async () => {
  const store = memoryStore()
  const a = manifest.open(store),
    b = manifest.open(store)
  value(await a.focus(0, 0))
  value(await b.focus(0, 0))
  value(value(a.get('bay')).send('raise'))
  value(await a.suspend())
  failure(await b.suspend(), 'save.conflict')
  assert.deepEqual(b.active, ['bay'])
  assert.equal(value(value(b.get('bay')).read(height)), 2)
  const changed = compileStreaming({
    ...trail,
    chunks: [chunk('bay', 0, 0, game(entity('Changed', component('x', 1)))), trail.chunks[1]],
  }).open(store)
  value(await changed.focus(15, 0))
  failure(await changed.focus(0, 0), 'snapshot.plan')
  assert.deepEqual(changed.active, ['jetty'])
  const corrupt = manifest.open({
    ...store,
    read: (key) => (key.endsWith('/bay') ? ok({ text: '{', revision: 1 }) : store.read(key)),
  })
  value(await corrupt.focus(15, 0))
  failure(await corrupt.focus(0, 0), 'save.invalid')
  assert.deepEqual(corrupt.active, ['jetty'])
  value(await a.focus(0, 0))
  assert.equal(value(value(a.get('bay')).read(height)), 7)
})

test('Aborted publication after an acknowledged write is safe to retry without replaying speculative outputs', async () => {
  const controller = new AbortController()
  const backing = memoryStore()
  const world = manifest.open({
    ...backing,
    async write(name, expected, text) {
      const result = await backing.write(name, expected, text)
      controller.abort()
      return result
    },
  })
  value(await world.focus(0, 0))
  const old = value(world.get('bay'))
  world.drain()
  const cancelled = failure(await world.focus(15, 0, controller.signal), 'stream.cancelled')
  assert.deepEqual(cancelled.context.saved, ['bay'])
  assert.deepEqual(world.active, ['bay'])
  assert.deepEqual(world.drain(), [])
  value(old.send('raise'))
  value(await world.focus(15, 0))
  assert.deepEqual(
    world.drain().map((e) => e.chunk),
    ['jetty'],
  )
  value(await world.focus(0, 0))
  assert.equal(value(value(world.get('bay')).read(height)), 7)
  assert.deepEqual(world.drain(), [])
  value(world.discard())
  failure(old.send('raise'), 'stream.stale')
})

test('Store errors named save.missing and failed startup do not create or expose a fresh run', async () => {
  const store = memoryStore()
  const world = manifest.open({ ...store, read: () => err(issue('save.missing', { phase: 'effect' })) })
  failure(await world.focus(0, 0), 'save.missing')
  assert.deepEqual(world.active, [])
  assert.deepEqual(world.drain(), [])
  const invalid = game(
    entity('Dock', when(at(seconds(0)), sequence(emit('ferry'), fail('pier.closed')))),
  )
  const next = compileStreaming({
    ...trail,
    chunks: [trail.chunks[0], chunk('pier', 1, 0, invalid)],
  }).open(store)
  value(await next.focus(0, 0))
  next.drain()
  const error = failure(await next.focus(14, 0), 'pier.closed')
  assert.deepEqual(next.drain(), [])
  assert.deepEqual(next.active, ['bay'])
  assert.equal(error.context.chunk, 'pier')
  assert.equal(error.context.committed, false)
  assert.deepEqual(error.path.slice(0, 3), ['chunks', 1, 'source'])
  assert.deepEqual(error.context.saved, [])
  assert.deepEqual(value(await store.read('stream.Trail/bay')), null)
  const dock = value(next.get('bay'))
  value(
    dock.subscribe(height, () => {
      throw new Error('lost UI')
    }),
  )
  const delivery = failure(dock.send('raise'), 'delivery.failed')
  assert.equal(delivery.context.committed, true)
  assert.equal(value(dock.read(height)), 7)
})
