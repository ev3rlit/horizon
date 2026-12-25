import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { stringify, parse } from 'yaml'
import {
  game,
  entity,
  component,
  when,
  event,
  increment,
  sequence,
  atomic,
  reject,
  fail,
  ref,
  compileGame,
  despawn,
  spawn,
  attach,
  ok,
  issue,
  err,
  type Result,
} from '../packages/engine/src/composition'
import {
  compilePersistence,
  compilePersistenceResult,
  persistence,
  saveOnChange,
  migrate,
  memoryStore,
  type SaveStore,
  type Migration,
} from '../packages/engine/src/persistence'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>) {
  if (r.ok) assert.fail('expected a failure')
  return r.error
}

const supplies = ref('Camp', 'supplies'),
  fuel = ref('Camp', 'fuel')
const camp = () =>
  entity(
    'Camp',
    component('supplies', 10),
    component('fuel', 4),
    component('wind', 7),
    when(event('trade'), increment('supplies', -1), increment('fuel', 2)),
    when(event('gust'), increment('wind', 1)),
    when(event('refuse'), atomic(increment('supplies', -2), reject('trade.refused'))),
    when(event('break'), sequence(increment('supplies', -1), fail('trade.failed'))),
  )
const plan = compileGame(game(camp(), entity('Beacon', component('light', 2))))
const spec = persistence('tundra', 1, saveOnChange(supplies, fuel))
const recording = () => {
  const memory = memoryStore()
  const writes: number[] = []
  const store: SaveStore = {
    ...memory,
    write(key, expected, body) {
      writes.push(expected)
      return memory.write(key, expected, body)
    },
  }
  const saves = compilePersistence(parse(stringify(spec)), store)
  return { writes, saves }
}

test('Only committed watched values schedule saves, once per synchronous group', async () => {
  const { writes, saves } = recording()
  const run = plan.create()
  const watcher = value(saves.watch('dusk', run))
  assert.deepEqual(saves.ir, spec)
  assert.equal(value(await watcher.flush()), 0)
  run.send('gust')
  assert.equal(problem(run.trySend('refuse')).code, 'trade.refused')
  await turn()
  assert.deepEqual(writes, [])
  run.send('trade')
  run.send('trade')
  run.advanceTo(1.5)
  assert.deepEqual(writes, [])
  await turn()
  assert.deepEqual(writes, [0])
  assert.equal(watcher.revision, 1)
  assert.equal(value(await saves.load('dusk')).snapshot.tick, 1_500_000)
  assert.equal(problem(run.trySend('break')).code, 'trade.failed')
  assert.equal(value(await watcher.flush()), 2)
  const { run: next, revision } = value(await saves.resume('dusk', plan))
  assert.equal(next.read(supplies), 7)
  assert.equal(next.read(fuel), 8)
  assert.equal(next.read(ref('Camp', 'wind')), 8)
  assert.equal(value(await watcher.close()), 2)
  run.send('trade')
  await turn()
  assert.deepEqual(writes, [0, 1])
  const resumed = value(saves.watch('dusk', next, { revision }))
  next.send('trade')
  assert.equal(value(await resumed.close()), 3)
  assert.equal(value(await resumed.close()), 3)
  assert.deepEqual(writes, [0, 1, 2])
  run.dispose()
  next.dispose()
})

test('Writing is serial and close freezes the final state even while the previous save is waiting', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const memory = memoryStore()
  const seen: number[] = []
  const saves = compilePersistence(spec, {
    ...memory,
    async write(name, expected, text) {
      seen.push(expected)
      if (expected === 0) await gate
      return memory.write(name, expected, text)
    },
  })
  const run = plan.create()
  const watcher = value(saves.watch('glow', run))
  run.send('trade')
  await turn()
  run.send('trade')
  await turn()
  run.send('trade')
  const closing = watcher.close()
  run.send('trade')
  run.dispose()
  assert.deepEqual(seen, [0])
  release()
  assert.equal(value(await closing), 2)
  assert.deepEqual(seen, [0, 1])
  assert.equal(value(await saves.resume('glow', plan)).run.read(supplies), 7)
})

test('An error pauses writes until an explicit retry and is observable even if the handler throws', async () => {
  const calls: number[] = [],
    notices: string[] = []
  const memory = memoryStore()
  const saves = compilePersistence(spec, {
    ...memory,
    write(key, expected, body) {
      calls.push(expected)
      if (calls.length === 1) return err(issue('disk.full', { phase: 'effect' }))
      return memory.write(key, expected, body)
    },
  })
  const run = plan.create()
  const watcher = value(
    saves.watch('dusk', run, {
      onError: (error) => {
        notices.push(error.code)
        throw Error('notification failed')
      },
    }),
  )
  run.send('trade')
  await turn()
  assert.deepEqual(notices, ['disk.full'])
  run.send('trade')
  await turn()
  const failed = problem(await watcher.flush())
  assert.equal(failed.code, 'save.notification')
  assert.equal(failed.cause?.code, 'disk.full')
  assert.deepEqual(calls, [0])
  assert.equal(value(await watcher.retry()), 1)
  assert.equal(value(await saves.resume('dusk', plan)).run.read(supplies), 8)
  run.send('trade')
  assert.equal(value(await watcher.close()), 2)
  assert.deepEqual(calls, [0, 0, 1])
})

test('A stale writer cannot overwrite a competing session or spin on a conflict', async () => {
  const { writes, saves } = recording()
  const run = plan.create()
  const watcher = value(saves.watch('dusk', run))
  value(await saves.save('dusk', run))
  run.send('trade')
  assert.equal(problem(await watcher.flush()).code, 'save.conflict')
  run.send('trade')
  await turn()
  assert.equal(problem(await watcher.close()).code, 'save.conflict')
  assert.deepEqual(writes, [0, 0])
  assert.equal(value(await saves.resume('dusk', plan)).run.read(supplies), 10)
})

for (const mode of ['rollback', 'dispose', 'respawn'])
  test(mode + ' prevents pending subscriptions from saving the new branch', async () => {
    const { writes, saves } = recording()
    const run = plan.create()
    const initial = run.snapshot()
    const watcher = value(saves.watch('dusk', run))
    run.send('trade')
    if (mode === 'rollback') value(run.rollback(initial))
    else if (mode === 'dispose') run.dispose()
    else value(run.edit(despawn('Camp'), spawn(camp())))
    await turn()
    const stopped = problem(await watcher.flush())
    assert.equal(stopped.kind, 'cancelled')
    assert.equal(stopped.cause?.code, 'ecs.stale')
    if (mode !== 'dispose') run.send('trade')
    assert.deepEqual(writes, [])
    assert.deepEqual(problem(await watcher.close()), stopped)
  })

test('Unrelated ECS edits preserve subscriptions and bad bindings report their policy location', async () => {
  const { writes, saves } = recording()
  const run = plan.create()
  const watcher = value(saves.watch('dusk', run))
  value(run.edit(attach('Beacon', component('lamp', 1))))
  run.send('trade')
  assert.equal(value(await watcher.close()), 1)
  assert.deepEqual(writes, [0])
  const missing = persistence('tundra', 1, saveOnChange(supplies, ref('Wind', 'gust')))
  const invalid = compilePersistence(missing, memoryStore())
  const failed = problem(invalid.watch('dusk', run))
  assert.equal(failed.code, 'save.unknownReference')
  assert.equal(failed.cause?.code, 'ecs.component')
  assert.equal(failed.cause?.context.name, 'Wind.gust')
  assert.deepEqual(failed.path, ['policies', 0, 'refs', 1])
  const duplicate = persistence('tundra', 1, saveOnChange([supplies, fuel]), saveOnChange(fuel))
  assert.deepEqual(problem(compilePersistenceResult(duplicate, memoryStore())).path, [
    'policies',
    1,
    'refs',
    0,
  ])
  const manual = compilePersistence(persistence('tundra', 1), memoryStore())
  assert.equal(problem(manual.watch('dusk', run)).code, 'save.noTriggers')
  assert.equal(problem(saves.watch('dusk', run, { revision: -1 })).code, 'schema.invalid')
})

test('A migration cannot smuggle a failure alongside a successful value', async () => {
  const store = memoryStore()
  value(await compilePersistence(spec, store).save('dusk', plan.create()))
  const bad: Migration = (snapshot) => ({ ...ok(snapshot), error: issue('inventory.failed') })
  const next = compilePersistence(persistence('tundra', 2, migrate(1, 'up')), store, { up: bad })
  const error = problem(await next.load('dusk'))
  assert.equal(error.code, 'save.migration')
  assert.equal(error.cause?.code, 'schema.invalid')
})

test('An error receiver cannot retry the same write before its failure has been delivered', async () => {
  let attempts = 0
  const broken = compilePersistence(spec, {
    ...memoryStore(),
    write() {
      attempts++
      return err(issue('disk.full'))
    },
  })
  const run = plan.create()
  const watcher = value(
    broken.watch('dusk', run, {
      onError() {
        if (attempts === 1) void watcher.retry()
      },
    }),
  )
  run.send('trade')
  assert.equal(problem(await watcher.flush()).code, 'disk.full')
  assert.equal(attempts, 1)
  assert.equal(problem(await watcher.retry()).code, 'disk.full')
  assert.equal(attempts, 2)
  await watcher.close()
})

test('A lying or malformed store never acknowledges progress', async () => {
  const invalid = compilePersistence(spec, {
    read: () => ({ ...ok(null), error: issue('invalid.store') }),
    write: () => ({ ...ok(1), error: issue('invalid.store') }),
  })
  const run = plan.create()
  assert.equal(problem(await invalid.load('dusk')).code, 'schema.invalid')
  assert.equal(problem(await invalid.save('dusk', run)).code, 'schema.invalid')
  const lying = compilePersistence(spec, { ...memoryStore(), write: () => ok(2) })
  const watcher = value(lying.watch('dusk', run))
  run.send('trade')
  assert.equal(problem(await watcher.close()).code, 'save.receipt')
  assert.equal(watcher.revision, 0)
})
