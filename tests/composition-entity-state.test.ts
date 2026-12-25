import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  compileGame,
  ref,
  type Game,
  type Output,
  type Result,
} from '../packages/engine/src/composition/index.js'
import {
  compileNetwork,
  network,
  replica,
  replicate,
  serverOnly,
  visibleTo,
} from '../packages/engine/src/network/index.js'
import {
  compilePersistence,
  memoryStore,
  persistence,
  saveOnChange,
} from '../packages/engine/src/persistence/index.js'

const encounter: Game = JSON.parse(
  readFileSync('docs/features/entity-modeling-language/examples/character/encounter.game.json', 'utf-8'),
)
const key = ref('Rowan', 'Health', 'current')
const current = (id: string) => ref(id, 'Health', 'current')
const ok = <T>(value: Result<T>) => {
  assert.ok(value.ok, JSON.stringify(value))
  return value.value
}

test('a placement edit never mutates an execution, checkpoint, template or sibling', () => {
  const start = compileGame(encounter)
  const original = structuredClone(start.ir)
  const run = start.create()
  let document = start
  const states: number[][] = []
  const observe = (sim: typeof run) =>
    states.push([
      document.create().read(key),
      ...['Rowan', 'Mira', 'Gate'].map((id) => sim.read(current(id))),
    ])
  observe(run)
  run.send('hit', { amount: 20 }, 'Rowan')
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  observe(run)
  document = start.withInitial({ target: key, value: 110 })
  observe(run)
  observe(start.create())
  observe(document.create())
  observe(start.restore(saved))
  assert.deepEqual(states, [
    [120, 120, 150, 100],
    [120, 100, 150, 100],
    [110, 100, 150, 100],
    [110, 120, 150, 100],
    [110, 110, 150, 100],
    [110, 100, 150, 100],
  ])
  const mismatch = document.tryRestore(saved)
  assert.ok(!mismatch.ok && mismatch.error.code === 'snapshot.plan')
  const inherited = start.withInitial({ target: key, template: 'Elite', value: 130 })
  assert.deepEqual(
    ['Rowan', 'Mira', 'Gate'].map((id) => inherited.create().read(current(id))),
    [120, 130, 100],
  )
  assert.throws(() => start.withInitial({ target: key, value: 20, template: 'Rock' }))
  assert.throws(() => start.withInitial({ target: ref('Rowan', 'Health', 'ratio'), value: 1 }))
  assert.throws(() => start.withInitial({ target: key, value: 99 }, { target: key, value: 100 }))
  assert.throws(
    () =>
      start.withInitial(
        { target: key, template: 'Elite', value: 110 },
        { target: ref('Rowan', 'Health', 'maximum'), template: 'Elite', value: 110 },
      ),
    /Rowan/,
  )
  assert.equal(document.fields('Rowan').find((field) => field.ref.path?.[0] === 'current')?.initial, 110)
  assert.deepEqual(start.ir, original)
  assert.deepEqual(encounter, original)
  assert.deepEqual(run.snapshot(), saved)
})

test('column relocation and reordered attributes preserve the trace, linked field and input origins', () => {
  const moved = structuredClone(encounter)
  moved.entities.reverse()
  moved.types = Object.fromEntries(Object.entries(moved.types!).reverse())
  const health = moved.types.Health
  assert.ok(health.type === 'struct')
  health.fields = Object.fromEntries(Object.entries(health.fields).reverse())
  const plans = [encounter, moved].map((source) => compileGame(source))
  assert.notDeepEqual(plans[0].graph.columns, plans[1].graph.columns)
  const traces = plans.map((plan) => {
    const events: Output[] = []
    const sim = plan.create({ onEmit: (e) => events.push(e) })
    const trace = [
      ['Rowan', 20],
      ['Gate', 110],
      ['Gate', 1],
      ['Mira', -1],
    ] as const
    const results = trace.map(([id, amount]) => {
      const result = sim.trySend('hit', { amount }, id)
      return [result.ok || result.error.code, sim.read(current(id)), sim.select('Living')]
    })
    const source = plan.sourceOf(key)!
    const index = plan.ir.entities.findIndex((e) => e.id === 'Rowan')
    assert.deepEqual(source.placement, ['entities', index])
    assert.deepEqual(source.inputs, [
      ['templates', 'Elite', 'values', 'Health', 'current'],
      ['entities', index, 'values', 'Health', 'current'],
    ])
    return { events, results, definition: source.definition, bases: source.bases }
  })
  assert.deepEqual(traces[0], traces[1])
  assert.deepEqual(
    traces[0].events.map((e) => [e.entity, e.value]),
    [
      ['Rowan', 100],
      ['Gate', 0],
    ],
  )
})

test('a nested signal has separate audience and transport identity from its siblings', () => {
  const maximum = ref('Rowan', 'Health', 'maximum')
  const plan = compileNetwork(
    network(
      encounter,
      replicate(key, serverOnly(), visibleTo('Owner')),
      replicate(maximum, serverOnly()),
    ),
  )
  const host = plan.server('Raid')
  const owner = replica('Owner'),
    spectator = replica('Viewer')
  for (const peer of [owner, spectator]) ok(peer.accept(ok(host.join(peer.id))))
  assert.equal(owner.read(key), 120)
  assert.equal(spectator.read(key), undefined)
  assert.equal(spectator.read(maximum), 150)
  ok(host.send('hit', { amount: 20 }, 'Rowan'))
  for (const peer of [owner, spectator]) {
    const packet = ok(host.frame(peer.id, peer.cursor))
    if (peer === spectator) assert.ok(!JSON.stringify(packet).includes('Health.current'))
    ok(peer.accept(packet))
  }
  assert.equal(owner.read(key), 100)
  assert.equal(spectator.read(key), undefined)
  assert.equal(spectator.read(maximum), 150)
  assert.equal(owner.command(key, 300).ok, false)
  assert.equal(host.read(key), 100)
})

test('distinct trigger paths share one committed save and resume only against the original plan', async () => {
  const plan = compileGame(encounter)
  const maximum = ref('Rowan', 'Health', 'maximum')
  const store = memoryStore()
  const program = persistence('Encounter', 1, saveOnChange(key, maximum))
  const saves = compilePersistence(program, store)
  const run = plan.create()
  const watch = ok(saves.watch('now', run))
  run.send('hit', { amount: 20 }, 'Rowan')
  assert.equal(ok(await watch.flush()), 1)
  assert.equal(ok(await watch.close()), 1)
  const resumed = ok(await saves.resume('now', plan))
  assert.equal(resumed.run.read(key), 100)
  assert.equal(resumed.run.read(maximum), 150)
  assert.equal(resumed.run.read(current('Mira')), 150)
  const latest = plan.withInitial({ target: key, value: 110 })
  const different = await saves.resume('now', latest)
  assert.ok(!different.ok && different.error.code === 'snapshot.plan')
  assert.equal(latest.create().read(key), 110)
})

test('a static immutable number cannot be silently replaced in a new checkpoint', () => {
  const source = structuredClone(encounter)
  const mass = source.types!.Mass
  assert.ok(mass.type === 'number')
  mass.immutable = true
  const plan = compileGame(source)
  const saved = structuredClone(plan.create().snapshot())
  const slot = plan.graph.columns.find((c) => c.component === 'Mass')!.offset
  saved.base[slot] = 11
  const bad = plan.tryRestore(saved)
  assert.ok(!bad.ok && bad.error.code === 'snapshot.invalid')
  assert.equal(plan.create().read(ref('Stone', 'Mass')), 10)
})
