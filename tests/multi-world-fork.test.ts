import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  ref,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds, diffWorlds } from '../packages/engine/src/worlds'

const rules = game(
  entity(
    'Knight',
    component('hp', 100),
    component('damage', 0),
    when(
      event('attack'),
      increment('damage', 20),
      increment('hp', -5),
      emit('file', 20),
      emit('network', 20),
    ),
    when(event('defend'), increment('hp', 2), emit('network', 0)),
    when(every(seconds(1)), increment('hp', -2), emit('tick')),
  ),
)
const plan = compileWorlds({
  version: 1,
  definitions: [{ id: 'battle', game: rules }],
  routes: [{ id: 'sync', from: 'battle', to: 'battle', output: 'network', event: 'defend' }],
})
const hp = ref('Knight', 'hp')

test('Fork Test: isolated attack and defense do not publish to live sockets, files, routes or views', async () => {
  const live = plan.create()
  const a = live.instantiate('battle', 'live', 71)
  const io: { file: number[]; network: number[] } = { file: [], network: [] }
  live.subscribe(a, ({ output: { name, value } }) => {
    if (name === 'file' || name === 'network') io[name].push(value)
  })
  live.start(a)
  live.advance(0.2)
  const saved = live.snapshot(a)
  const attack = live.fork(saved, 'attack'),
    defend = live.fork(saved, 'defend')
  assert.equal(live.inspect(attack).mode, 'prediction')
  assert.throws(() => live.connect('sync', attack, a), /world.isolated/)
  assert.throws(() => live.connect('sync', a, defend), /world.isolated/)
  assert.throws(
    () =>
      live.subscribe(attack, () => {
        throw Error('callback')
      }),
    /world.isolated/,
  )
  assert.throws(() => live.resume(defend), /world.isolated/)
  assert.throws(() => live.reset(defend), /world.isolated/)
  await assert.rejects(
    live.openView(attack, { id: 'map', camera: 'top', target: 'display', assets: [] }, () => {
      throw Error('must not mount')
    }),
    /world.isolated/,
  )
  for (const branch of [attack, defend]) {
    live.post(branch, branch.id)
    live.step(branch, 60)
  }
  assert.deepEqual([live.read(attack, hp), live.read(defend, hp)], [93, 100])
  assert.deepEqual(
    live.requests(attack).map((r) => r.output.name),
    ['file', 'network', 'tick'],
  )
  assert.deepEqual(io, { file: [], network: [] })
  const after = live.snapshot(defend)
  const change = diffWorlds(live.snapshot(attack), after)
  assert.ok(change.changes.some((d) => d.before === 93 && d.after === 100 && d.path[1] === 'base'))
  assert.equal(diffWorlds(live.snapshot(attack), after, 1).truncated, true)
  assert.equal(diffWorlds(after, after).changes.length, 0)
  live.dispose(attack)
  assert.deepEqual(live.snapshot(defend), after)
  live.dispose(defend)
  const clone = live.restore(after, 'clone')
  assert.throws(() => live.connect('sync', clone, a), /world.isolated/)
  live.dispose(clone)
  assert.deepEqual(live.snapshot(a), saved)
  live.post(a, 'attack')
  live.advance(1)
  assert.deepEqual(io, { file: [20], network: [20] })
  live.close()
})
test('recording captures ordered posts, pending suffix and outputs for offline replay without duplicate delivery', () => {
  const live = plan.create()
  const a = live.instantiate('battle', 'A')
  live.start(a)
  live.pause(a)
  live.post(a, 'attack')
  const log = live.record(a)
  live.step(a, 3)
  live.post(a, 'defend')
  live.post(a, 'attack')
  live.step(a, 60)
  live.post(a, 'defend')
  const tape = log.finish()
  assert.deepEqual(
    tape.replay.inputs.map((row) => row.step),
    [3, 3, 63],
  )
  const before = live.snapshot(a)
  const replay = live.replay(tape.initial, JSON.parse(JSON.stringify(tape.replay)))
  assert.deepEqual(replay.requests, tape.requests)
  assert.deepEqual(replay.snapshot.simulation, before.simulation)
  assert.deepEqual(replay.snapshot.inbox, before.inbox)
  assert.deepEqual(live.list(), [a])
  assert.deepEqual(live.snapshot(a), before)
  assert.notEqual(replay.inspection.handle, a)
  assert.throws(() => log.finish(), /world.recording/)
  live.close()
})
test('invalid journals and broken recordings cannot alter or retain the running game', () => {
  const live = plan.create()
  const h = live.instantiate('battle', 'playing')
  live.start(h)
  const before = live.snapshot(h)
  for (const inputs of [
    [{ step: 1, event: 'missing' }],
    [
      { step: 2, event: 'attack' },
      { step: 1, event: 'defend' },
    ],
    [{ step: 4, event: 'attack' }],
    [{ step: 0, event: 'attack', scene: 'unloaded' }],
  ])
    assert.throws(() => live.replay(before, { steps: 3, inputs }))
  assert.deepEqual(live.snapshot(h), before)
  const recording = live.record(h)
  assert.throws(() => live.record(h), /world.recording/)
  live.dispose(h)
  assert.throws(() => recording.finish(), /world.recording/)
  assert.equal(live.stats().subscriptions, 0)
  live.close()
})

test('the log captures the delivered command even when its sender is gone and no route exists during replay', () => {
  const live = plan.create()
  const a = live.instantiate('battle', 'A')
  const b = live.instantiate('battle', 'B')
  live.start(a)
  live.start(b)
  live.connect('sync', a, b)
  const tape = live.record(b)
  live.post(a, 'attack')
  live.advance(1)
  live.dispose(a)
  live.advance(0.1)
  const journal = tape.finish()
  assert.deepEqual(journal.replay.inputs, [{ step: 60, event: 'defend', value: 20 }])
  const replay = live.replay(journal.initial, journal.replay)
  assert.deepEqual(replay.requests, journal.requests)
  assert.deepEqual(replay.snapshot.simulation, live.snapshot(b).simulation)
  assert.equal(live.stats().connections, 0)
  assert.equal(live.read(b, hp), 100)
  live.close()
})
