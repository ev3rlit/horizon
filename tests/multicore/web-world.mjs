import {
  add,
  compileGame,
  component,
  createGameCompiler,
  derive,
  despawn,
  divide,
  emit,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  set,
  spawn,
  system,
  when,
} from 'everlight-engine/composition'
import { webCpuPool } from 'everlight-engine/cpu/web'
import { asWorldPool, compileWorlds } from 'everlight-engine/worlds'

function check(condition, label) {
  if (!condition) throw Error(label)
}
function same(actual, expected, label) {
  if (Object.is(actual, expected)) return
  check(JSON.stringify(actual) === JSON.stringify(expected), label)
}
function take(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

const enabled = { optimizations: { batchBroadcast: true } }
function meter(i, initial = i) {
  return entity('M' + i, component('level', initial), derive('scaled', multiply(ref('level'), 2)))
}
function meters(n, effect = increment('level', payload()), row = (i) => meter(i)) {
  return game(
    Array.from({ length: n }, (_, i) => row(i)),
    system('Heat', matching('level'), when(event('change'), effect)),
  )
}

function broadcast(n) {
  const plan = compileGame(meters(n), enabled)
  const changes = []
  const observed = plan.create({ onChange: (t) => changes.push(t.target) })
  const batched = plan.create()
  try {
    const before = observed.inspect()
    for (const run of [batched, observed]) {
      run.send('change', 0)
      same(run.inspect(), before, 'B1 zero changed state')
    }
    same(changes, [], 'B1 zero notification')
    for (const run of [batched, observed]) run.send('change', 1)
    const state = batched.inspect()
    same(state, observed.inspect(), 'B1 scalar and batch state')
    same(changes.length, 2 * n, 'B1 notification count')
    for (let i = 0; i < n; i++) {
      const prefix = 'M' + i + '.'
      same(changes[2 * i], prefix + 'level', 'B1 base order')
      same(changes[2 * i + 1], prefix + 'scaled', 'B1 derived order')
      same(state.values[prefix + 'level'], i + 1, 'B1 base')
      same(state.values[prefix + 'scaled'], 2 * (i + 1), 'B1 derived')
    }
    same(batched.broadcastStats().rows, 2 * n, 'B1 batches')
    same(observed.broadcastStats().scalar, 2, 'B1 observed')
    same(observed.broadcastStats().excluded.reason, 'observer', 'B1 observation guard')
  } finally {
    observed.dispose()
    batched.dispose()
  }
}

function exclusions() {
  const overflow = meters(32, undefined, (i) => meter(i, i === 1 ? Number.MAX_VALUE / 2 : i))
  for (const [source, delta, target] of [
    [overflow, Number.MAX_VALUE / 4],
    [meters(32, set('level', add(ref('M0', 'level'), payload()))), 2],
    [meters(32, increment(ref('M0', 'level'), payload())), 2],
    [meters(32, set('level', divide(ref('level'), payload()))), 2],
    [meters(32, emit('changed', ref('level'))), 2],
    [meters(32), 2, 'M1'],
  ]) {
    const a = compileGame(source, enabled).create()
    const b = compileGame(source).create()
    try {
      const result = a.trySend('change', delta, target)
      same(result, b.trySend('change', delta, target), 'B2/B3 scalar result')
      same(a.inspect(), b.inspect(), 'B2/B3 scalar state')
      const stats = a.broadcastStats()
      check(
        stats.batch === 0 && stats.scalar === 1 && stats.excluded?.path.length,
        'B2/B3 single fallback',
      )
      if (source === overflow) {
        same(result.error.code, 'math.nonFinite', 'B2 code')
        same(result.error.path, ['entities', 1, 'components', 1, 'value'], 'B2 path')
        same(result.error.context.committed, true, 'B2 commit')
        same(stats.excluded.reason, 'numeric', 'B2 reason')
        for (let i = 0; i < 32; i++) {
          same(
            a.read(ref('M' + i, 'level')),
            i === 0 ? delta : i === 1 ? Number.MAX_VALUE / 2 : i,
            'B2 prefix',
          )
        }
      } else check(result.ok, 'B3 scalar execution')
    } finally {
      a.dispose()
      b.dispose()
    }
  }
}

function revisions() {
  let value = ref('level')
  for (let i = 0; i < 32; i++) value = add(value, payload())
  const source = meters(32, set('level', value))
  const compiler = createGameCompiler()
  const scalar = compiler.compile(source).plan.create()
  const plan = compiler.compile(source, enabled).plan
  const batched = plan.create()
  const limited = plan.create({ broadcastBytes: 511 })
  try {
    for (const run of [scalar, batched, limited]) run.send('change', 0.03)
    same(batched.broadcastStats().last, 'batch', 'B4 recompile')
    same(limited.broadcastStats().excluded.reason, 'capacity', 'B4 scratch')
    same(batched.inspect(), scalar.inspect(), 'B4 association')
    same(limited.inspect(), scalar.inspect(), 'B4 scratch result')
    const copy = plan.restore(batched.snapshot())
    try {
      const stale = copy.handle('M0')
      for (const run of [copy, scalar]) {
        take(run.edit(despawn('M0')))
        run.send('change', 2)
        take(run.edit(spawn(meter(0, 99))))
      }
      same(copy.broadcastStats().excluded.reason, 'size', 'B4 removal')
      same(copy.trySend('change', 1, stale).error.code, 'ecs.stale', 'B4 stale handle')
      same(copy.read(ref('M0', 'level')), 99, 'B4 stale write')
      for (const run of [copy, scalar]) run.send('change', 1)
      same(copy.broadcastStats().last, 'batch', 'B4 relink')
      same(copy.inspect(), scalar.inspect(), 'B4 recycled state')
    } finally {
      copy.dispose()
    }
  } finally {
    scalar.dispose()
    batched.dispose()
    limited.dispose()
  }
}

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

async function budget(live) {
  const worlds = []
  for (const id of ['A', 'B', 'C']) {
    const h = await live.instantiate('Bell', id)
    worlds.push(h)
    await live.start(h)
  }
  if (live.execution)
    same(
      live.execution().owners.map((o) => o.slot),
      [0, 1, 2],
      'W3 placement',
    )
  for (const [delta, maxSteps, expected] of [
    [
      1,
      4,
      [
        [2, 0],
        [1, 0],
        [1, 0],
      ],
    ],
    [
      0,
      1,
      [
        [2, 0],
        [2, 0],
        [1, 1],
      ],
    ],
    [
      0,
      undefined,
      [
        [2, 0],
        [2, 0],
        [2, 0],
      ],
    ],
  ]) {
    await live.advance(delta, 'virtual', maxSteps ? { maxSteps } : undefined)
    const state = await Promise.all(
      worlds.map(async (h) => {
        const w = await live.inspect(h)
        return [w.steps, w.deferred]
      }),
    )
    same(state, expected, 'W3 catch-up budget')
  }
  async function stale(h) {
    try {
      await live.inspect(h)
    } catch (error) {
      return same(error.data?.code, 'world.stale', 'W3 stale fault')
    }
    throw Error('W3 invalid world accepted')
  }
  const old = worlds[0]
  await stale({ ...old })
  const next = await live.restore(await live.snapshot(old), old.id, old)
  same(next.generation, 4, 'W3 replacement')
  await stale(old)
  check((await live.inspect(next)).handle === next, 'W3 handle identity')
}

async function routes(live, manual) {
  const a = await live.instantiate('Bell', 'A')
  const b = await live.instantiate('Bell', 'B')
  for (const h of [a, b]) await live.start(h)
  await live.connect('again', a, b)
  await live.connect('again', b, a)
  await live.post(a, 'ring', 3)
  if (manual) {
    for (const h of [a, b]) await live.pause(h)
    await live.step(a)
    await live.step(b)
  } else await live.advance(1)
  const pending = async (h) => (await live.snapshot(h)).inbox.map((i) => i.value)
  same(await pending(a), manual ? [12] : [], 'W4 A')
  same(await pending(b), manual ? [] : [6], 'W4 B')
}

export async function verifyWorlds() {
  for (const n of [32, 1025, 8192]) broadcast(n)
  exclusions()
  revisions()
  const root = webCpuPool(3, new URL('cpu-worker.js', location.href))
  const pool = asWorldPool(root)
  try {
    for (const run of [budget, (live) => routes(live, true), (live) => routes(live, false)]) {
      for (const resident of [false, true]) {
        const live = resident
          ? await bells.createAsync({
              mode: 'parallel',
              pool,
              coLocate: run === budget ? [] : [['A', 'B']],
            })
          : bells.create()
        try {
          await run(live)
        } finally {
          await live.close()
        }
      }
      same(root.inspect().used, 0, 'W3/W4 worker release')
    }
  } finally {
    await pool.close()
    await root.close()
  }
}
