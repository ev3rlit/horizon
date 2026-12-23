import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  at,
  compileGame,
  emit,
  entity,
  event,
  game,
  payload,
  records,
  rows,
  seconds,
  when,
} from 'everlight-engine/composition'
import { call, compileContexts, read, set } from 'everlight-engine/context'
import {
  bindMetricContext,
  compileMetrics,
  counter,
  gauge,
  histogram,
  metricProcessor,
  observe,
  setGauge,
} from 'everlight-engine/metrics'
import { compileWorlds } from 'everlight-engine/worlds'

// One source counts every weapon. The two quests differ only in where they start.
function forestHunt() {
  const hunt = metricProcessor('Hunt')
  const forest = { monster: 'goblin', region: 'forest' }
  const kills = (output, weapon, region = 'forest') => ({
    output,
    entity: 'Ranger',
    write: {
      kind: 'increment',
      metric: 'combat.kills',
      labels: { ...forest, weapon, region },
      value: 'output',
    },
  })
  const tracking = hunt.declare({
    owner: 'A',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'player',
      instruments: [counter('combat.kills', { labels: ['region', 'monster', 'weapon'] })],
      views: [
        { id: 'lifetime', metric: 'combat.kills', op: 'sum', labels: forest },
        { id: 'progress', metric: 'combat.kills', op: 'increase', since: 'accept', labels: forest },
      ],
      alerts: [{ id: 'complete', view: 'progress', when: 'atLeast', threshold: 30, once: true }],
    },
    collectors: [
      kills('sword', 'sword'),
      kills('bow', 'bow'),
      kills('cave', 'sword', 'cave'),
      { output: 'accepted', write: { kind: 'mark', name: 'accept' } },
    ],
  })
  const ranger = entity(
    'Ranger',
    when(event('sword'), emit('sword', payload())),
    when(event('bow'), emit('bow', payload())),
    when(event('cave'), emit('cave', payload())),
    when(event('accept'), emit('accepted', payload())),
  )

  // Only the game can approve a claim. The HUD has no write access to the ledger.
  const rewards = rows.rules(records('Rewards', 1, z.strictObject({ claimed: z.int().nonnegative() })), {
    completed: rows.port('query', { reads: ['Hunt.progress'] }, 0, (get) => {
      const book = get(hunt)
      return () => book.lastEvent('complete')?.generation ?? 0
    }),
  })
  const generation = rows.read('input')
  const claims = rewards.declare(
    { claimed: 0 },
    {
      data: {},
      views: {},
      guards: {
        claim: rows.all(
          rows.eq(generation, rows.op('completed')),
          rows.op('lt', rows.read('state.claimed'), generation),
        ),
      },
      commands: { claim: [rows.set('claimed', generation), rows.emit('grant', generation)] },
    },
  )
  const plan = compileGame(game(ranger, tracking, claims), { processors: [hunt, rewards] })
  // This in-memory ledger models a durable, unique key in the reward service.
  // Keep it outside the rollback branch and scope it to the campaign and player.
  const grants = new Map()
  const output = {
    onNotice({ processor, name, value }) {
      if (processor !== 'Rewards' || name !== 'grant') return
      const key = JSON.stringify(['campaign1', 'A', 'forestHunter', value])
      if (!grants.has(key)) grants.set(key, 100)
    },
  }
  const start = plan.create(output)
  start.send('sword', 18)
  start.send('accept', 1)
  start.send('cave', 1)
  start.send('bow', 12)
  assert.deepEqual(start.processor(hunt).values, { lifetime: 30, progress: 12 })
  assert.equal(start.processor(rewards).command('claim', 1), false)
  const checkpoint = JSON.parse(JSON.stringify(start.snapshot()))
  start.dispose()

  const run = plan.restore(checkpoint, output)
  const book = run.processor(hunt)
  const screens = compileContexts({
    version: 1,
    inputs: [
      { id: 'limited', type: 'number', default: 0, max: 20 },
      { id: 'progress', type: 'number', default: 0 },
    ],
  }).create()
  const hud = screens.open({ kind: 'screen', id: 'hud' })
  const broken = bindMetricContext(book, hud, [{ view: 'progress', key: 'limited', empty: 0 }])
  assert.equal(hud.read('limited'), 12)
  const failed = run.trySend('sword', 18)
  assert.ok(!failed.ok && failed.error.context.committed)
  broken.dispose()
  const fixed = bindMetricContext(book, hud, [{ view: 'progress', key: 'progress', empty: 0 }])
  assert.equal(hud.read('progress'), 30)
  assert.equal(book.read('lifetime'), 48)
  assert.equal(run.processor(rewards).command('claim', 2), false)
  assert.equal(run.processor(rewards).command('claim', 1), true)
  const complete = run.snapshot()
  const reconnected = plan.restore(complete, output)
  assert.equal(reconnected.processor(rewards).command('claim', 1), false)
  reconnected.dispose()

  assert.ok(run.rollback(checkpoint).ok)
  assert.throws(() => fixed.sync(), /metrics.disposed/)
  run.send('sword', 18)
  assert.equal(run.processor(rewards).command('claim', 1), true)
  assert.deepEqual(run.snapshot(), complete)
  assert.deepEqual([...grants.values()], [100])
  const result = { ...run.processor(hunt).values, grants: grants.size }
  run.dispose()
  screens.dispose()
  return result
}

// The source of unread counts is the current set of rows. No combat log is needed.
function redDots() {
  const keys = ['quest', 'mail', 'achievement']
  const count = (kind) => [rows.where(rows.eq(rows.field('kind'), kind)), rows.reduce(rows.count())]
  const counts = rows.derive(
    rows.pipe(rows.read('input'), rows.facet(Object.fromEntries(keys.map((k) => [k, count(k)])))),
  )
  const live = compileContexts({
    version: 1,
    inputs: keys.map((id) => ({
      id,
      type: 'number',
      default: 0,
      integer: true,
      min: 0,
      scopes: ['player'],
      persistence: 'transient',
    })),
    derived: [
      {
        id: 'menu.total',
        type: 'number',
        value: call('sum', call('sum', read('quest'), read('mail')), read('achievement')),
      },
    ],
  }).create()
  const player = live.open({ id: 'A', kind: 'player' })
  const other = live.open({ id: 'B', kind: 'player' })
  const stop = counts.subscribe((value) => player.apply(keys.map((key) => set(key, value[key]))))
  function publish(tick, sizes) {
    const rows = keys.flatMap((kind, i) => Array.from({ length: sizes[i] }, () => ({ kind })))
    counts.commit({ rows, tick, revision: 1 })
  }
  publish(1, [3, 5, 1])
  const screens = ['play', 'previewEn', 'previewJa'].map((id) =>
    live.open({ id, kind: 'screen', parent: player.id }),
  )
  const updates = screens.map(() => [])
  screens.forEach((screen, i) => screen.subscribe('menu.total', (n) => updates[i].push(n)))
  assert.deepEqual(
    screens.map((screen) => screen.read('menu.total')),
    [9, 9, 9],
  )
  publish(2, [2, 6, 1])
  assert.deepEqual(updates, [[], [], []])
  publish(3, [1, 6, 1])
  assert.deepEqual(updates, [[8], [8], [8]])
  assert.equal(other.read('menu.total'), 0)
  assert.throws(() => screens[0].apply([set('quest', 999)]), /scopeKind/)
  stop()
  counts.dispose()
  live.dispose()
  return updates
}

function battle() {
  const combat = game(
    entity('Mage', when(at(seconds(10)), emit('hit', 100)), when(at(seconds(12)), emit('hit', 50))),
    metricProcessor().declare({
      owner: 'arena',
      program: {
        version: 1,
        scope: 'world',
        clock: 'simulation',
        instruments: [counter('damage', { retention: 5 })],
        views: [{ id: 'dps', metric: 'damage', op: 'rate', window: 5 }],
        recordings: [{ view: 'dps', retention: 30 }],
      },
      collectors: [{ output: 'hit', write: { kind: 'increment', metric: 'damage', value: 'output' } }],
    }),
  )
  const live = compileWorlds({
    version: 1,
    definitions: [{ id: 'combat', game: combat, clock: { hz: 10 } }],
  }).create()
  const world = live.instantiate('combat', 'A')
  live.start(world)
  const costs = compileMetrics({
    version: 1,
    scope: 'world',
    clock: 'wall',
    instruments: [
      gauge('tickP99', { unit: 'ms' }),
      histogram('advance', { unit: 'ms', retention: 60, buckets: [1, 4, 8, 16] }),
    ],
    views: [{ id: 'p99', metric: 'advance', op: 'quantile', quantile: 0.99, window: 60 }],
  }).create('A')
  const origin = performance.now()
  function advance(seconds) {
    const start = performance.now()
    assert.deepEqual(live.advance(seconds), [])
    const end = performance.now()
    costs.commit(Math.round((end - origin) * 1e3), [
      setGauge('tickP99', live.profile(world).ticks.p99Ms),
      observe('advance', end - start),
    ])
  }
  advance(14.9)
  live.pause(world)
  advance(60)
  assert.equal(live.metrics(world).read('dps'), 30)
  live.resume(world)
  advance(0.1)
  assert.equal(live.metrics(world).read('dps'), 10)
  advance(2)
  const trace = live
    .metrics(world)
    .recording('dps')
    .map((p) => [p.tick / 1e6, p.value])
  assert.deepEqual(trace, [
    [0, 0],
    [10, 20],
    [12, 30],
    [15, 10],
    [17, 0],
  ])
  assert.equal(costs.series('advance')[0].count, 4)
  assert.equal(costs.read('p99'), Math.max(...costs.history('advance').map((p) => p.value)))
  costs.dispose()
  live.close()
  return trace
}

console.log(JSON.stringify({ hunt: forestHunt(), menuUpdates: redDots(), dps: battle() }))
