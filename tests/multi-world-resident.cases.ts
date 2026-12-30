import { residentLimitCases } from './multi-world-resident-limits.cases.js'
import {
  at,
  chance,
  clock,
  component,
  divide,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  parallel,
  payload,
  P,
  random,
  runtime,
  scene,
  seconds,
  sequence,
  snapshot,
  when,
  world,
} from '../packages/engine/src/public.js'
import { asWorldPool, compileWorlds, worldBuild } from '../packages/engine/src/worlds/index.js'
import { set } from '../packages/engine/src/context/index.js'
import { a, b, player, room } from './multi-world-declaration-fixture.js'

export function residentCases(
  test: (name: string, run: () => Promise<void>) => void,
  assert: typeof import('node:assert/strict'),
  openWorldPool: (size: number) => import('../packages/engine/src/worlds/index.js').WorldPool,
  openCpuPool: (size: number) => import('../packages/engine/src/cpu/index.js').CpuPool,
) {
  residentLimitCases(test, assert, openWorldPool)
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
    return {
      refs,
      project: runtime.define(
        def,
        refs.map(({ id }) => world.instance(id, def.id)),
      ),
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

  for (const width of [0, 1, 3]) {
    test('W1/W2 preflight, ordered partial failure and replay on ' + width + ' workers', async () => {
      const { project, refs } = line()
      const pool = width ? openWorldPool(width) : undefined
      const options = pool ? { mode: 'parallel' as const, pool } : { mode: 'serial' as const }
      const live = await runtime.runAsync(project, options)
      const reference = runtime.run(project)
      try {
        const compare = async (request: runtime.Request) => {
          const actual = await live.dispatch(request)
          const expected = runtime.dispatch(reference, request)
          assert.deepEqual(actual, expected)
          return actual
        }
        const run = (operation: runtime.Operation) => compare({ verb: 'execute', operation })
        await run(sequence(world.pause(refs[0]), world.step(world.ref('missing'))))
        await run(parallel(snapshot.capture(refs[0], 'shared'), snapshot.capture(refs[1], 'shared')))
        await run(
          sequence(
            world.pause(refs[0]),
            parallel(world.step(refs[1]), sequence(world.step(refs[2]), event.post(refs[2], 'missing'))),
          ),
        )
        await compare({ verb: 'observe' })
        for (const [i, h] of refs.entries()) await run(event.post(h, 'add', i === 1 ? 0 : 2))
        await run(event.post(refs[1], 'add', 3))
        const result = await run(parallel(refs.map((h) => world.step(h))))
        assert(!result.ok)
        assert.equal(result.error.code, 'math.divideByZero')
        await compare({ verb: 'observe' })
        await run(world.step(refs[2]))
        await compare({ verb: 'query', query: world.inspect(refs[2]) })
      } finally {
        runtime.close(reference)
        await live.close()
        await pool?.close()
      }
    })
  }
  test('W3 shared budget, stable handles and independent checkpoint', async () => {
    const pool = openWorldPool(3)
    const live = await bells.createAsync({ pool, mode: 'parallel' })
    try {
      const worlds = await Promise.all(['A', 'B', 'C'].map((h) => live.instantiate('Bell', h)))
      for (const h of worlds) await live.start(h)
      assert.deepEqual(
        live.execution().owners.map((o) => o.slot),
        [0, 1, 2],
      )
      const inspect = async () =>
        Promise.all(
          worlds.map(async (h) => {
            const w = await live.inspect(h)
            return [w.steps, w.deferred]
          }),
        )
      await live.advance(1, 'virtual', { maxSteps: 4 })
      assert.deepEqual(await inspect(), [
        [2, 0],
        [1, 0],
        [1, 0],
      ])
      await live.advance(0, 'virtual', { maxSteps: 1 })
      assert.deepEqual(await inspect(), [
        [2, 0],
        [2, 0],
        [1, 1],
      ])
      await live.advance(0)
      assert.deepEqual(await inspect(), [
        [2, 0],
        [2, 0],
        [2, 0],
      ])
      const a = worlds[0]
      await assert.rejects(live.inspect({ ...a }), /world.stale/)
      const next = await live.restore(await live.snapshot(a), a.id, a)
      assert.equal(next.generation, 4)
      await assert.rejects(live.inspect(a), /world.stale/)
      assert.equal((await live.inspect(next)).handle, next)
      const saved = await live.checkpoint()
      const resumed = await bells.createAsync({ mode: 'serial', resume: saved })
      try {
        const [copy] = await resumed.list()
        assert.deepEqual(copy, next)
        await assert.rejects(resumed.inspect(next), /world.stale/)
        assert.deepEqual(await resumed.snapshot(copy), await live.snapshot(next))
      } finally {
        await resumed.close()
      }
    } finally {
      await live.close()
      await pool.close()
    }
  })
  test('W4 delivering after catch-up versus separate manual steps', async () => {
    const pool = openWorldPool(2)
    try {
      for (const manual of [true, false]) {
        const live = await bells.createAsync({ pool, mode: 'parallel', coLocate: [['A', 'B']] })
        try {
          const [a, b] = await Promise.all(['A', 'B'].map((h) => live.instantiate('Bell', h)))
          for (const h of [a, b]) await live.start(h)
          await live.connect('again', a, b)
          await live.connect('again', b, a)
          await live.post(a, 'ring', 3)
          if (manual) {
            await live.pause(a)
            await live.pause(b)
            await live.step(a)
            await live.step(b)
          } else await live.advance(1)
          assert.deepEqual(
            (await live.snapshot(a)).inbox.map((i) => i.value),
            manual ? [12] : [],
          )
          assert.deepEqual(
            (await live.snapshot(b)).inbox.map((i) => i.value),
            manual ? [] : [6],
          )
        } finally {
          await live.close()
        }
      }
    } finally {
      await pool.close()
    }
  })

  test('W5 mixed automatic and manual clocks, time zero, revision, scene replacement and root context', async () => {
    const project = runtime.define(
      event.route('damage', event.from(a, 'hit'), event.to(b, 'damage')),
      world.instance('B', 'receiver', clock.fixed(30)),
      world.instance('A', 'sender', clock.fixed(60)),
      world.instance('C', 'room', clock.manual()),
      room,
      world.define('receiver', player, scene.place('village', 'town')),
      world.define('sender', entity.define('wolf', when(at(seconds(0)), emit('hit')))),
      scene.define('village', entity.define('merchant', component.health(100))),
    )
    const pool = openWorldPool(2)
    const outputs: string[] = []
    const live = await runtime.runAsync(project, {
      mode: 'parallel',
      pool,
      onPublished: (b) => outputs.push(...b.outputs.map((o) => o.output.name)),
    })
    const sync = runtime.run(project)
    try {
      const compare = async (request: runtime.Request) => {
        const actual = await live.dispatch(request)
        const expected = runtime.dispatch(sync, request)
        assert.deepEqual(actual, expected)
      }
      assert.deepEqual(outputs, ['hit'])
      await compare({ verb: 'observe' })
      await compare({ verb: 'execute', operation: runtime.advance(1) })
      assert.deepEqual(
        runtime.observe(sync).worlds.map((w) => w.steps),
        [60, 30, 0],
      )
      await compare({ verb: 'apply', change: world.configure(a, clock.fixed(15), world.paused()) })
      await compare({
        verb: 'apply',
        change: {
          baseRevision: 0,
          patch: [{ op: 'replace', path: '/instances/A/state', value: 'running' }],
        },
      })
      await compare({
        verb: 'apply',
        change: {
          baseRevision: 1,
          patch: [
            { op: 'replace', path: '/instances/B/state', value: 'paused' },
            { op: 'replace', path: '/instances/C/clock/source', value: 'virtual' },
          ],
        },
      })
      await compare({ verb: 'observe' })
      const resumed = await runtime.runAsync(project, {
        mode: 'serial',
        resume: await live.checkpoint(),
      })
      try {
        assert.deepEqual(
          await resumed.dispatch({ verb: 'observe' }),
          runtime.dispatch(sync, { verb: 'observe' }),
        )
        const query = { verb: 'query', query: { op: 'runtime.declaration', kind: 'query' } } as const
        assert.deepEqual(await resumed.dispatch(query), runtime.dispatch(sync, query))
      } finally {
        await resumed.close()
      }
    } finally {
      await live.close()
      runtime.close(sync)
      await pool.close()
    }

    const low = compileWorlds({
      ...bells.ir,
      scenes: [{ id: 'room', game: bells.ir.definitions[0].game }],
      contexts: {
        version: 1,
        inputs: [{ id: 'language', type: 'string', default: 'en', choices: ['en', 'ko'] }],
      },
    })
    const pool2 = openWorldPool(2)
    const host = await low.createAsync({ mode: 'parallel', pool: pool2 })
    try {
      const x = await host.instantiate('Bell', 'A')
      const y = await host.instantiate('Bell', 'B')
      await host.start(x)
      await host.start(y)
      assert.equal(await host.applyContext([set('language', 'ko')]), 4)
      assert.equal(await host.applyContext([set('language', 'en')], y), 5)
      assert.equal(await host.applyContext([set('language', 'ko')], y), 6)
      assert.equal((await host.inspectContext('language', x)).value, 'ko')
      assert.equal((await host.inspectContext('language', y)).value, 'ko')
      await assert.rejects(host.connect('again', x, y), /world.unsupported/)
      await assert.rejects(host.advance(1, 'virtual', { budgetMs: 3 }), /world.unsupported/)
      const old = await host.place(x, 'room', 'town')
      await host.postScene(old, 'ring', 2)
      const fresh = await host.place(x, 'room', 'town', old)
      assert.equal((await host.inspect(x)).pending, 0)
      await assert.rejects(host.postScene(old, 'ring', 1), /world.stale/)
      await assert.rejects(host.postScene({ ...fresh }, 'ring', 1), /world.stale/)
      assert.equal((await host.scenes(x))[0], fresh)
      const checkpoint = await host.checkpoint()
      const resumed = await low.createAsync({ resume: checkpoint })
      try {
        const [z, q] = await resumed.list()
        assert.deepEqual(
          await resumed.inspectContext('language', q),
          await host.inspectContext('language', y),
        )
        assert.equal(await resumed.applyContext([set('language', 'en')]), 7)
        assert.equal((await resumed.inspectContext('language', z)).value, 'en')
        assert.deepEqual((await resumed.scenes(z))[0], fresh)
      } finally {
        await resumed.close()
      }
      checkpoint.data[checkpoint.data.length - 1] ^= 1
      await assert.rejects(low.createAsync({ resume: checkpoint }), /world.snapshot/)
    } finally {
      await host.close()
      await pool2.close()
    }
  })

  test('W6 restoring common slots in parallel preserves random streams and a failed replace retains ownership', async () => {
    const coin = world.define(
      'coin',
      entity.define(
        'coin',
        component.value(0),
        when(every(seconds(1)), chance(P(0.5), increment('value', 1))),
      ),
    )
    const project = runtime.define(coin, world.instance('A', 'coin', clock.manual(1), random.seed(55)))
    const pool = openWorldPool(3)
    const live = await runtime.runAsync(project, { mode: 'parallel', pool })
    const sync = runtime.run(project)
    try {
      const compare = async (operation: runtime.Operation) => {
        const request = { verb: 'execute', operation } as const
        const expected = runtime.dispatch(sync, request)
        assert(expected.ok)
        assert.deepEqual(await live.dispatch(request), expected)
      }
      await compare(
        sequence(
          world.step(a, 20),
          snapshot.capture(a, 'base'),
          parallel(
            snapshot.restore(snapshot.ref('base'), world.instance('B', 'coin')),
            snapshot.restore(snapshot.ref('base'), world.instance('C', 'coin', random.seed(0))),
          ),
        ),
      )
      assert.deepEqual(
        live.execution().owners.map((o) => o.slot),
        [0, 1, 2],
      )
      await compare(parallel(world.step(a, 5), world.step(b, 5), world.step(world.ref('C'), 5)))
      for (const h of [a, b, world.ref('C')]) await compare(snapshot.capture(h))
      const resume = await live.checkpoint()
      const again = await runtime.runAsync(project, { resume })
      try {
        const query = { verb: 'query', query: snapshot.read(snapshot.ref('base')) } as const
        assert.deepEqual(await again.dispatch(query), runtime.dispatch(sync, query))
      } finally {
        await again.close()
      }
    } finally {
      runtime.close(sync)
      await live.close()
      await pool.close()
    }

    const host = await bells.createAsync()
    try {
      const h = await host.instantiate('Bell', 'sender')
      await host.start(h)
      const saved = await host.snapshot(h)
      await assert.rejects(host.restore({ ...saved, version: 0 }, h.id, h))
      assert.equal((await host.list())[0], h)
      assert.equal((await host.reset(h)).generation, 2)
    } finally {
      await host.close()
    }
  })

  test('R2 automatic selection uses the full idle root, bounds pending calls and releases exactly once', async () => {
    const { project } = line()
    const plan = runtime.compile(project)
    const root = openCpuPool(2)
    const pool = asWorldPool(root)
    const deployment = { environment: 'test', observation: 'all' }
    const profile = {
      version: 1 as const,
      workers: 2,
      reportId: 'sample',
      build: worldBuild(runtime.core(plan)),
      planId: plan.hash,
      declaration: plan.ir,
      groups: [['A'], ['B'], ['C']],
      ...deployment,
    }
    try {
      const live = await runtime.runAsync(plan, {
        pool,
        profile,
        deployment,
        limits: { pendingRequests: 1 },
      })
      assert.equal(live.execution().reason, 'measured')
      assert.equal(root.inspect().used, 2)
      await assert.rejects(runtime.runAsync(plan, { mode: 'parallel', pool }), /world.workerBusy/)
      assert.throws(() => pool.reserve(), /world.workerBusy/)
      const busy = await runtime.runAsync(plan, { pool, profile, deployment })
      assert.equal(busy.execution().reason, 'busy')
      await busy.close()
      const first = live.dispatch({ verb: 'observe' }),
        second = live.dispatch({ verb: 'observe' }),
        overflow = live.dispatch({ verb: 'observe' })
      const result = await overflow
      assert(!result.ok)
      assert.equal(result.error.code, 'world.workerCapacity')
      assert.deepEqual(await first, await second)
      await Promise.all([live.close(), live.close()])
      assert.deepEqual(root.inspect(), { used: 0, retiring: 0, pending: 0, bytes: 0 })
      const release = pool.reserve()
      release()
      const unmeasured = await runtime.runAsync(plan, {
        pool,
        profile: { ...profile, build: 'other' },
        deployment,
      })
      assert.equal(unmeasured.execution().reason, 'profile-mismatch')
      await unmeasured.close()
      await assert.rejects(
        runtime.runAsync(plan, { pool, mode: 'parallel', limits: { installBytes: 1 } }),
        /world.workerCapacity/,
      )
      assert.deepEqual(root.inspect(), { used: 0, retiring: 0, pending: 0, bytes: 0 })
    } finally {
      await pool.close()
      await root.close()
    }
  })

  test('W4/W6 transitive co-location and ordered delivery through a cycle, including a split manual step', async () => {
    const pool = openWorldPool(2)
    const low = await bells.createAsync({
      mode: 'parallel',
      pool,
      coLocate: [
        ['A', 'C'],
        ['B', 'C'],
      ],
      limits: { attemptsPerPacket: 1 },
    })
    try {
      const [second, first, target, isolated] = await Promise.all(
        ['B', 'A', 'C', 'D'].map((id) => low.instantiate('Bell', id)),
      )
      for (const h of [second, first, target, isolated]) await low.start(h)
      assert.deepEqual(
        low.execution().owners.map((o) => o.slot),
        [0, 0, 0, 1],
      )
      await low.connect('again', second, target)
      await low.connect('again', first, target)
      await low.connect('again', target, first)
      await assert.rejects(low.connect('again', first, isolated), /world.unsupported/)
      assert.equal((await low.connections()).length, 3)
      await low.post(second, 'ring', 2)
      await low.post(first, 'ring', 1)
      await low.advance(1)
      assert.deepEqual(
        (await low.snapshot(target)).inbox.map((v) => v.value),
        [2, 4],
      )
      await low.advance(1)
      assert.deepEqual(
        (await low.snapshot(first)).inbox.map((v) => v.value),
        [4, 8],
      )
      await low.pause(first)
      await low.connect('again', first, first)
      await low.step(first, 3)
      assert.deepEqual(
        (await low.snapshot(first)).inbox.map((v) => v.value),
        [8, 16],
      )
      assert.deepEqual(
        (await low.snapshot(target)).inbox.map((v) => v.value),
        [8, 16],
      )
    } finally {
      await low.close()
      await pool.close()
    }
  })

  test('W6 outputs already emitted survive a later failure and route limits preserve diagnostic order', async () => {
    const sender = world.define(
      'Sender',
      clock.manual(1),
      entity.define(
        'Horn',
        component('n', 0),
        when(event.received('send'), emit('request', payload())),
        when(event.received('fault'), increment('n', divide(1, payload()))),
      ),
    )
    const receiver = {
      ...world.define(
        'Receiver',
        clock.manual(1),
        entity.define(
          'Store',
          component('n', 0),
          when(event.received('receive'), increment('n', payload())),
        ),
      ),
      capacity: 2,
    }
    const project = runtime.define(
      sender,
      receiver,
      world.instance('A', sender.id),
      world.instance('B', receiver.id),
      event.route('deliver', event.from(a, 'request'), event.to(b, 'receive'), {
        min: 1,
        max: 3,
        integer: true,
      }),
    )
    const pool = openWorldPool(2)
    const outputs: number[] = []
    const live = await runtime.runAsync(project, {
      mode: 'parallel',
      pool,
      onPublished: (b) => outputs.push(...b.outputs.map((o) => o.output.value)),
    })
    const sync = runtime.run(project)
    try {
      const compare = async (operation: runtime.Operation) => {
        const request = { verb: 'execute', operation } as const
        assert.deepEqual(await live.dispatch(request), runtime.dispatch(sync, request))
      }
      await compare(
        sequence(
          ...[4, 2.5, 2, 1, 3].map((n) => event.post(a, 'send', n)),
          event.post(a, 'fault', 0),
          world.step(a),
        ),
      )
      assert.deepEqual(outputs, [4, 2.5, 2, 1, 3])
      const observed = runtime.observe(sync)
      assert.deepEqual(
        observed.diagnostics.map((d) => d.code),
        ['world.payload', 'world.payload', 'world.capacity'],
      )
      assert.deepEqual(await live.dispatch({ verb: 'observe' }), { ok: true, value: observed })
      await compare(world.step(b))
      await compare(snapshot.capture(b))
    } finally {
      runtime.close(sync)
      await live.close()
      await pool.close()
    }
  })

  test('R2 exact queued byte allowance, cancellation of queued work and bounded chunk reassembly', async () => {
    const { project } = line()
    const request = { verb: 'observe' } as const
    const bytes = new TextEncoder().encode(JSON.stringify([request])).byteLength
    for (const allowance of [bytes, bytes - 1]) {
      const live = await runtime.runAsync(project, { limits: { pendingBytes: allowance } })
      try {
        const first = live.dispatch(request)
        const queued = live.dispatch(request)
        const result = await queued
        assert.equal(result.ok, allowance === bytes)
        if (!result.ok) assert.equal(result.error.code, 'world.workerCapacity')
        assert((await first).ok)
        assert.equal(live.execution().pending, 0)
      } finally {
        await live.close()
      }
    }
    const pool = openWorldPool(1)
    const live = await bells.createAsync({
      mode: 'parallel',
      pool,
      limits: { maxChunkBytes: 128, checkpointInterval: 1 },
    })
    try {
      const h = await live.instantiate('Bell', 'A')
      await live.start(h)
      await live.post(h, 'ring', 42)
      await live.advance(1)
      assert.equal((await live.inspect(h)).values['Bell.count'], 1)
      const active = live.inspect(h)
      const queued = assert.rejects(live.inspect(h), /world.closed/)
      await Promise.all([live.close(), live.close(), active, queued])
      assert.equal(live.execution().bytes, 0)
    } finally {
      await live.close()
      await pool.close()
    }
  })
}
