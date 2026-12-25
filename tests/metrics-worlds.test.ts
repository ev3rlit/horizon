import test from 'node:test'
import assert from 'node:assert/strict'
import {
  at,
  emit,
  entity,
  game,
  event,
  payload,
  seconds,
  when,
  type Processor,
} from '../packages/engine/src/composition'
import { compileWorlds, diffWorlds, evaluateWorlds } from '../packages/engine/src/worlds'
import { nodeWorldPool } from '../packages/engine/src/worlds/node'
import { compileContexts } from '../packages/engine/src/context'
import { bindMetricContext, counter, metricProcessor } from '../packages/engine/src/metrics'

const metrics = metricProcessor()
const battle = game(
  entity(
    'Archer',
    when(at(seconds(10)), emit('damage', 100)),
    when(at(seconds(12)), emit('damage', 50)),
    when(event('attack'), emit('damage', payload())),
  ),
  metrics.declare({
    owner: 'player',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'player',
      instruments: [counter('damage', { retention: 5 })],
      views: [
        { id: 'dps', metric: 'damage', op: 'rate', window: 5 },
        { id: 'total', metric: 'damage', op: 'sum' },
      ],
      alerts: [{ id: 'combo', view: 'total', when: 'atLeast', threshold: 150, once: true }],
      recordings: [{ view: 'dps', retention: 20 }],
    },
    collectors: [{ output: 'damage', write: { kind: 'increment', metric: 'damage', value: 'output' } }],
  }),
)
const project = {
  version: 1,
  definitions: [{ id: 'battle', game: battle, clock: { hz: 10 } }],
  scenes: [{ id: 'duel', game: battle }],
}
const plan = compileWorlds(JSON.parse(JSON.stringify(project)))
const ui = compileContexts({ version: 1, inputs: [{ id: 'dps', type: 'number', default: 0 }] })
const links = [{ view: 'dps', key: 'dps' }]

test('the paused clock retains 30 DPS until 15s, falls to 10 then 0 at 17s across save and replacement', () => {
  const live = plan.create(),
    screen = ui.create()
  const first = live.instantiate('battle', 'A')
  const previous = live.metrics(first)
  let closes = 0
  const notified: number[] = []
  previous.onClose(() => closes++)
  previous.subscribe('dps', (value) => notified.push(value!))
  const hud = screen.open({ id: 'hud', kind: 'screen' })
  const binding = bindMetricContext(previous, hud, links)
  live.start(first)
  assert.deepEqual(live.advance(14.9), [])
  live.pause(first)
  const saved = live.snapshot(first)
  assert.equal(previous.tick, 14900000)
  assert.equal(previous.nextTick, 15e6)
  assert.equal(hud.read('dps'), 30)
  live.advance(60)
  assert.deepEqual(live.snapshot(first), saved)
  const bad = JSON.parse(JSON.stringify(saved))
  bad.simulation.processors[0].state.owner = 'other'
  assert.throws(() => live.restore(bad, 'A', first), /metrics.snapshot/)
  assert.equal(closes, 0)
  assert.equal(live.metrics(first), previous)
  const resumed = live.restore(JSON.parse(JSON.stringify(saved)), 'A', first)
  assert.equal(closes, 1)
  assert.throws(() => live.metrics(first), /world.stale/)
  assert.throws(() => previous.read('dps'), /metrics.disposed/)
  assert.throws(() => binding.sync(), /metrics.disposed/)
  const next = live.metrics(resumed)
  assert.equal(next.lastEvent('combo')?.tick, 12e6)
  const rebound = bindMetricContext(next, hud, links)
  live.resume(resumed)
  live.advance(0.1)
  assert.equal(hud.read('dps'), 10)
  assert.equal(next.nextTick, 17e6)
  live.advance(2)
  assert.equal(hud.read('dps'), 0)
  assert.equal(next.nextTick, null)
  assert.equal(next.read('total'), 150)
  assert.deepEqual(
    next.recording('dps').map((p) => p.value),
    [0, 20, 30, 10, 0],
  )
  assert.deepEqual(notified, [20, 30])
  const reset = live.reset(resumed)
  assert.equal(live.metrics(reset).read('total'), 0)
  assert.throws(() => rebound.sync(), /disposed/)
  live.close()
  screen.dispose()
})

test('owners are isolated even with identical names, runtime generations and scene-local clocks', () => {
  const live = plan.create(),
    other = plan.create()
  const a = live.instantiate('battle', 'A'),
    b = live.instantiate('battle', 'B'),
    foreign = other.instantiate('battle', 'A')
  assert.deepEqual(foreign, a)
  assert.throws(() => live.metrics(foreign), /world.stale/)
  assert.throws(() => live.metrics({ ...a }), /world.stale/)
  assert.throws(() => live.metrics(a, 'Unknown'), /processor.missing/)
  live.start(a)
  live.start(b)
  live.advance(1)
  const duel = live.place(a, 'duel', 'west')
  const scene = live.metrics(duel)
  live.postScene(duel, 'attack', 30)
  live.post(a, 'attack', 75)
  live.advance(1)
  assert.deepEqual([scene.tick, live.metrics(a).tick], [1e6, 2e6])
  assert.equal(scene.read('dps'), 6)
  assert.equal(live.metrics(a).read('dps'), 15)
  assert.equal(live.metrics(b).read('total'), 0)
  assert.equal(other.metrics(foreign).read('total'), 0)
  const saved = live.snapshot(a)
  const restored = other.restore(saved, 'copy')
  assert.deepEqual(other.metrics(other.scenes(restored)[0]).values, scene.values)
  const replacement = live.place(a, 'duel', 'west', duel)
  assert.throws(() => scene.read('dps'), /disposed/)
  assert.throws(() => live.metrics(duel), /stale/)
  const active = live.metrics(replacement)
  assert.equal(active.read('total'), 0)
  live.unload(replacement)
  assert.throws(() => active.read('dps'), /disposed/)
  live.close()
  other.close()
})

test('a bad screen is reported without failing the world, retrying gameplay or blocking other screens', () => {
  const live = plan.create()
  const a = live.instantiate('battle', 'A')
  live.start(a)
  const source = live.metrics(a)
  const limited = compileContexts({
    version: 1,
    inputs: [{ id: 'dps', type: 'number', default: 0, max: 10 }],
  }).create()
  const old = limited.open({ id: 'old', kind: 'screen' })
  const binding = bindMetricContext(source, old, links)
  const seen: number[] = []
  source.subscribe('dps', (value) => seen.push(value!))
  assert.deepEqual(live.advance(12), [])
  assert.equal(live.inspect(a).status, 'running')
  assert.deepEqual(seen, [20, 30])
  assert.equal(old.read('dps'), 0)
  assert.deepEqual(
    live.diagnostics().map((d) => d.code),
    ['world.observer', 'world.observer'],
  )
  assert.ok(live.diagnostics().every((d) => d.context.committed && d.context.processor === 'Metrics'))
  binding.dispose()
  const fresh = ui.create()
  const replacement = fresh.open({ id: 'fresh', kind: 'screen' })
  bindMetricContext(source, replacement, links)
  assert.equal(replacement.read('dps'), 30)
  assert.equal(source.read('total'), 150)
  live.advance(5)
  assert.equal(replacement.read('dps'), 0)
  live.close()
  limited.dispose()
  fresh.dispose()
})

test('a recording, prediction and two worker threads reproduce the same metric state without live effects', async () => {
  const live = plan.create()
  const a = live.instantiate('battle', 'A')
  const deliveries: string[] = []
  live.metrics(a).observe((u) => deliveries.push(...u.events.map((e) => e.id)))
  live.start(a)
  live.pause(a)
  const log = live.record(a)
  live.step(a, 110)
  live.post(a, 'attack', 25)
  live.step(a, 25)
  const tape = log.finish()
  const end = live.snapshot(a)
  const replay = live.replay(tape.initial, tape.replay)
  assert.deepEqual(replay.snapshot.simulation, end.simulation)
  assert.deepEqual(replay.requests, tape.requests)
  assert.ok(diffWorlds(tape.initial, end).changes.some((c) => c.path.includes('processors')))
  const branch = live.fork(end, 'copy')
  assert.throws(() => live.metrics(branch), /world.isolated/)
  live.step(branch, 55)
  assert.deepEqual(live.snapshot(a), end)
  const pool = nodeWorldPool(2)
  try {
    const jobs = [
      { id: 'attack', replay: tape.replay },
      { id: 'idle', replay: { steps: 170, inputs: [] } },
    ]
    const serial = await evaluateWorlds(plan, tape.initial, jobs)
    const parallel = await evaluateWorlds(plan, tape.initial, jobs, { pool })
    assert.equal(new Set(parallel.runs.map((r) => r.thread)).size, 2)
    assert.deepEqual(parallel.results, serial.results)
    assert.deepEqual(parallel.results[0].snapshot.simulation, end.simulation)
    assert.deepEqual(deliveries, ['combo'])
  } finally {
    await pool.close()
    live.close()
  }
})

test('reserved data collectors cannot be replaced by native code or make a second native processor portable', () => {
  const native: Processor = {
    id: 'External',
    version: 1,
    link() {
      return {
        dependencies: { reads: [], writes: [], emits: [] },
        open() {
          return { api: {}, save: () => 0, dispose() {} }
        },
      }
    },
  }
  assert.throws(
    () => compileWorlds(project, { processors: [{ ...native, id: metrics.id }] }),
    /world.processorOverride/,
  )
  const mixed = game(battle, {
    version: 1,
    entities: [],
    systems: [],
    processors: [{ id: native.id, version: 1, parameters: {} }],
  })
  const live = compileWorlds(
    { ...project, definitions: [{ id: 'battle', game: mixed }] },
    { processors: [metrics, native] },
  ).create()
  const a = live.instantiate('battle', 'A')
  assert.throws(() => live.snapshot(a), /world.unsupported/)
  assert.throws(() => live.metrics(a, native.id), /processor.missing/)
  live.close()
})
