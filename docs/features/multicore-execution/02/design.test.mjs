// Contract witnesses for 02. These run the existing engine and the 01 evidence only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import {
  clock,
  component,
  derive,
  divide,
  emit,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  parallel,
  payload,
  ref,
  runtime,
  sequence,
  system,
  when,
  world,
} from '../../../../packages/engine/src/public.ts'
import { compileGame } from '../../../../packages/engine/src/composition/index.ts'
import { compileWorlds } from '../../../../packages/engine/src/worlds/index.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const { gates, pairs, improvement } = JSON.parse(read('./acceptance.json'))
const groups = (name) => JSON.parse(gunzipSync(read('../01/measurements/' + name + '.json.gz'))).groups
const median = (xs) => {
  assert.equal(xs.length, pairs.length)
  return xs.toSorted((a, b) => a - b)[2]
}
const p95 = (xs) => xs.toSorted((a, b) => a - b)[Math.ceil(0.95 * xs.length) - 1]

test('01 · only one large live row split clears the latency gates, its neighbor does not', () => {
  const passing = []
  for (const name of ['compute-node', 'compute-web']) {
    const data = groups(name).filter((g) => ['E2', 'E3'].includes(g.test))
    for (const g of data.filter((x) => x.count > 1)) {
      const ratios = g.rows.map(({ a, b }) => p95(b.elapsed) / p95(a.elapsed))
      const wins = ratios.filter((r) => r < 1).length
      if (wins < gates.wins || !(median(ratios) <= gates.largeP95) || !g.proof.overlap) continue
      if (median(g.rows.map(({ a, b }) => b.stats.p99 / a.stats.p99)) > gates.p99) continue
      const one = data.find(
        (x) =>
          x.test === g.test &&
          x.variant === g.variant &&
          x.ops === g.ops &&
          x.n === g.n &&
          x.count === 1,
      )
      assert(one)
      if (median(g.rows.map((r) => p95(r.b.elapsed))) < median(one.rows.map((r) => p95(r.b.elapsed))))
        passing.push([name, g.test, g.variant, g.ops, g.count, g.n])
    }
  }
  assert.deepEqual(passing, [['compute-web', 'E2', 'shared', 32, 2, 8192]])
  const neighbor = groups('compute-web').find(
    (g) => g.test === 'E2' && g.variant === 'shared' && g.ops === 32 && g.count === 2 && g.n === 4096,
  )
  assert(median(neighbor.rows.map(({ a, b }) => p95(b.elapsed) / p95(a.elapsed))) > gates.largeP95)
  assert(passing.length < gates.consecutiveSizesForRowWorkers)
})

test('01 · separate throughput, screen cost and mixed placement decisions', () => {
  const sum = (xs) => xs.reduce((total, n) => total + n, 0)
  const throughput = (name, n) =>
    median(
      groups(name)
        .find((g) => g.variant === 'resident' && g.count === 4 && g.n === n)
        .rows.map(({ a, b }) => sum(a.elapsed) / sum(b.elapsed)),
    )
  assert(throughput('world-node', 100) >= gates.nodeThroughput)
  assert(throughput('world-web', 100) > 1)
  assert(throughput('world-node', 10) < 1)
  assert(throughput('world-web', 10) > 1)
  const [screen] = groups('screen-web')
  const latency = (g, k) => median(g.rows.map(({ a, b }) => p95(b[k]) / p95(a[k])))
  assert(median(screen.rows.map(({ b }) => p95(b.elapsed))) <= gates.browserRoundMs * 1000)
  assert(latency(screen, 'host') <= gates.browserHostP95)
  assert(latency(screen, 'submitted') <= gates.browserSubmitP95)
  const mixed = groups('mixed-web').find((g) => g.variant === '1-to-2')
  assert(latency(mixed, 'elapsed') > 1)
  assert.equal((1 + improvement.maxChanges) * pairs.length, improvement.maxPairsPerCondition)
})

function meters(values) {
  return compileGame(
    game(
      values.map((v, i) => entity('M' + i, component('x', v), derive('double', multiply(2, ref('x'))))),
      system('S', matching('x'), when(event('sample'), increment('x', payload()))),
    ),
  )
}

test('B1 · numeric no-op keeps causes, an observed update stays in linked order', () => {
  const changes = []
  const sim = meters(Array.from({ length: 32 }, (_, i) => i)).create({
    onChange: (t) => changes.push(t.target),
  })
  try {
    const before = sim.inspect()
    sim.send('sample', 0)
    assert.deepEqual(sim.inspect(), before)
    assert.deepEqual(changes, [])
    sim.send('sample', 1)
    assert.deepEqual(
      changes,
      Array.from({ length: 32 }, (_, i) => ['M' + i + '.x', 'M' + i + '.double']).flat(),
    )
    assert.equal(sim.inspect().causes['M31.x'], 'S/M31#0')
    assert.equal(sim.inspect().values['M31.double'], 64)
  } finally {
    sim.dispose()
  }
})

test('B2 · a failing derived value leaves only the earlier rows committed', () => {
  const initial = Array.from({ length: 32 }, (_, i) => (i === 1 ? Number.MAX_VALUE / 2 : i))
  const sim = meters(initial).create()
  try {
    const delta = Number.MAX_VALUE / 4
    const r = sim.trySend('sample', delta)
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'math.nonFinite')
    assert.deepEqual(r.error.path, ['entities', 1, 'components', 1, 'value'])
    assert.equal(r.error.context.committed, true)
    assert.equal(r.error.context.rule, 'S/M1#0')
    const { values, causes } = sim.inspect()
    for (const [i, v] of initial.entries()) {
      const expected = i === 0 ? delta : v
      assert.equal(values['M' + i + '.x'], expected)
      assert.equal(values['M' + i + '.double'], 2 * expected)
      assert.equal(causes['M' + i + '.x'], i === 0 ? 'S/M0#0' : 'M' + i + '.x')
    }
  } finally {
    sim.dispose()
  }
})

function line() {
  const refs = ['A', 'B', 'C'].map((id) => world.ref(id))
  const def = world.define(
    'Line',
    clock.manual(1),
    entity.define(
      'Gauge',
      component('total', 0),
      when(event.received('add'), increment('total', divide(6, payload()))),
    ),
  )
  const session = runtime.run(
    runtime.define(
      def,
      refs.map(({ id }) => world.instance(id, def.id)),
    ),
  )
  return {
    session,
    refs,
    execute: (operation) => runtime.dispatch(session, { verb: 'execute', operation }),
  }
}

test('W1 · an invalid suffix rejects a valid prefix before a pause or a write', () => {
  const {
    session,
    refs: [a],
    execute,
  } = line()
  try {
    const before = runtime.observe(session)
    const r = execute(sequence(world.pause(a), world.step(world.ref('absent'))))
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'runtime.instance')
    assert.deepEqual(r.error.path, ['operation', 'operations', 1, 'target', 'id'])
    assert.equal(r.error.context.committed, false)
    assert.deepEqual(runtime.observe(session), before)
  } finally {
    runtime.close(session)
  }
})

test('W2 · B consumes a failing input, the next input stays queued, C remains untouched', () => {
  const { session, refs, execute } = line()
  try {
    for (const [i, target] of refs.entries())
      assert(execute(event.post(target, 'add', i === 1 ? 0 : 2)).ok)
    assert(execute(event.post(refs[1], 'add', 3)).ok)
    const r = execute(parallel(refs.map((target) => world.step(target))))
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'math.divideByZero')
    assert.deepEqual(r.error.path, [
      'operation',
      'operations',
      1,
      'definitions',
      0,
      'game',
      'entities',
      0,
      'rules',
      0,
      'effects',
      0,
      'value',
    ])
    assert.equal(r.error.context.completed, 1)
    assert.equal(r.error.context.committed, false)
    assert.deepEqual(
      runtime
        .observe(session)
        .worlds.map((w) => [w.handle.id, w.status, w.steps, w.pending, w.values['Gauge.total']]),
      [
        ['A', 'running', 1, 0, 3],
        ['B', 'failed', 0, 1, 0],
        ['C', 'running', 0, 1, 0],
      ],
    )
    assert(execute(world.step(refs[2])).ok)
    assert.equal(runtime.query(session, world.inspect(refs[2])).values['Gauge.total'], 3)
  } finally {
    runtime.close(session)
  }
})

const bells = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'Bell',
      clock: { hz: 2 },
      game: game(
        entity(
          'Bell',
          component('count', 0),
          when(event('ring'), increment('count', 1), emit('echo', payload())),
        ),
      ),
    },
  ],
  routes: [{ id: 'again', from: 'Bell', to: 'Bell', output: 'echo', event: 'ring', scale: 2 }],
})

test('W3 · shared step budget, unpaid work and an exact replacement capability', () => {
  const live = bells.create()
  try {
    const all = ['A', 'B', 'C'].map((id) => live.instantiate('Bell', id))
    for (const h of all) live.start(h)
    const state = () => all.map((h) => [live.inspect(h).steps, live.inspect(h).deferred])
    live.advance(1, 'virtual', { maxSteps: 4 })
    assert.deepEqual(state(), [
      [2, 0],
      [1, 0],
      [1, 0],
    ])
    live.advance(0, 'virtual', { maxSteps: 1 })
    assert.deepEqual(state(), [
      [2, 0],
      [2, 0],
      [1, 1],
    ])
    live.advance(0)
    assert.deepEqual(state(), [
      [2, 0],
      [2, 0],
      [2, 0],
    ])
    const old = all[0]
    assert.throws(() => live.inspect({ ...old }), /world.stale/)
    const next = live.restore(live.snapshot(old), old.id, old)
    assert.equal(next.generation, 4)
    assert.throws(() => live.inspect(old), /world.stale/)
    assert.equal(live.inspect(next).steps, 2)
  } finally {
    live.close()
  }
})

test('W4 · router flushes after all catch-up rounds, but between separate manual steps', () => {
  for (const manual of [false, true]) {
    const live = bells.create()
    try {
      const [a, b] = ['A', 'B'].map((id) => live.instantiate('Bell', id))
      for (const h of [a, b]) live.start(h)
      live.connect('again', a, b)
      live.connect('again', b, a)
      live.post(a, 'ring', 3)
      if (manual) {
        for (const h of [a, b]) live.pause(h)
        live.step(a)
        live.step(b)
      } else live.advance(1)
      assert.deepEqual(
        live.snapshot(b).inbox.map((i) => i.value),
        manual ? [] : [6],
      )
      assert.deepEqual(
        live.snapshot(a).inbox.map((i) => i.value),
        manual ? [12] : [],
      )
      assert.equal(live.inspect(b).values['Bell.count'], manual ? 1 : 0)
    } finally {
      live.close()
    }
  }
})
