import { createExecutionHost, compileExecution } from 'everlight-engine/execution'
import { ok } from 'everlight-engine/result'
import { terrainAdapter, terrainExecution } from '../packages/rendering/src/features/field/execution.ts'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.ts'

export function executionCases(test, assert, openPool) {
  const take = (result) => {
    assert.equal(result.ok, true, JSON.stringify(result.error))
    return result.value
  }
  function refused(result, code) {
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'execution.' + code, JSON.stringify(result.error))
  }
  const owner = (id, config = 2, generation = 1) => ({ scope: { id, generation }, config })
  const request = ({ scope }, seq = 1, clock = 'sample') => ({
    scope,
    clock,
    seq,
    through: seq * 1_000_000,
    inputs: [],
    cuts: {},
  })
  const host = take(createExecutionHost([seriesAdapter(), seriesAdapter(true), terrainAdapter]))
  const empty = { used: 0, pending: 0, retiring: 0, bytes: 0 }
  const serial = { mode: 'serial' }
  function root(t, width = 2) {
    const pool = openPool(width)
    t.after(async () => {
      await pool.close()
      assert.deepEqual(pool.inspect(), empty)
    })
    return pool
  }
  const parallel = (pool, placement = 'sessions', workers = 1) => ({
    mode: 'parallel',
    pool,
    placement,
    workers,
  })
  const open = async (source, options = serial) => take(await host.openExecutionBatch(source, options))
  const run = async (batch, ...items) => take(await batch.advance(items))

  test('X2 • reject uncovered effects, malformed declarations and colliding addresses before claiming a worker', async (t) => {
    const pool = root(t)
    const s = seriesSource([owner('a')])
    const shared = {
      ...seriesAdapter(),
      authorize: (_scope, _path, w) => ok({ [w.writes[0]]: 'shared' }),
    }
    refused(createExecutionHost([shared, shared]), 'adapter')
    const aliases = take(createExecutionHost([shared]))
    for (const options of [serial, {}, parallel(pool)]) {
      refused(await aliases.openExecutionBatch(s, options), 'writeConflict')
      for (const mutate of [(a) => (a.adapter.schema = 'bad'), (a) => (a.adapter.id = 'absent')]) {
        const source = structuredClone(s)
        mutate(source)
        refused(await host.openExecutionBatch(source, options), 'adapter')
      }
      for (const mutate of [
        (a) => (a.registry.work.left.executor = 'device'),
        (a) => (a.registry.work.total.effects = ['network']),
        (a) => a.sessions.push(owner('a', 2, 3)),
        (a) => (a.sessions = Array.from({ length: 65 }, (_, i) => owner('s' + i))),
      ]) {
        const source = structuredClone(s)
        mutate(source)
        refused(await host.openExecutionBatch(source, options), 'unsupported')
      }
    }
    const collision = {
      ...seriesAdapter(),
      authorize: (_scope, _path, w) => ok({ [w.writes[0]]: w.writes[0] }),
    }
    refused(
      await take(createExecutionHost([collision])).openExecutionBatch(
        seriesSource([owner('a'), owner('b')]),
        parallel(pool),
      ),
      'writeConflict',
    )
    for (const options of [
      { mode: 'auto', workers: 2 },
      { mode: 'parallel' },
      { mode: 'serial', pool },
      { mode: 'parallel', placement: 'prepare', pool, workers: 3 },
    ])
      refused(await host.openExecutionBatch(s, options), 'unsupported')
    assert.deepEqual(pool.inspect(), empty)
  })

  test('X3 • a producer depending on the first is read locally or by an owner, never prepared ahead', async (t) => {
    const pool = root(t)
    const input = owner('normal')
    const source = seriesSource([input], seriesAdapter(true))
    refused(await host.openExecutionBatch(source, parallel(pool, 'prepare', 2)), 'unsupported')
    for (const opts of [serial, parallel(pool)]) {
      const batch = await open(source, opts)
      const { rows } = await run(batch, request(input))
      assert.deepEqual(rows[0].outputs, [33])
      assert.equal(rows[0].report.notices[0].turn[1].reads.left.revision, 1)
      await batch.close()
    }
  })

  test('X3/X4 • reverse candidate delivery, real ticket order, retry and generation-safe restore', async (t) => {
    const pool = root(t)
    const input = owner('retry')
    const source = seriesSource([input])
    const calls = []
    const adapter = seriesAdapter()
    const traced = {
      ...adapter,
      prepare(job, result) {
        calls.push([job.work, job.ticket.run, job.ticket.attempt])
        return adapter.prepare(job, result)
      },
    }
    const api = take(createExecutionHost([traced]))
    const batch = take(await api.openExecutionBatch(source, parallel(pool, 'prepare', 2)))
    const first = await run(batch, request(input))
    assert.equal(first.publication, 1)
    assert.deepEqual(first.rows[0].outputs, [])
    assert.equal(first.rows[0].report.notices[0].receipt.status, 'failed')
    refused(await batch.advance([request(input, 2)]), 'pending')
    refused(await batch.checkpoint(), 'pending')
    assert.deepEqual((await run(batch, request(input))).rows[0].outputs, [27])
    assert.deepEqual(calls, [
      ['left', 1, 1],
      ['right', 1, 1],
      ['left', 1, 2],
      ['right', 1, 2],
      ['total', 1, 2],
    ])
    const resume = take(await batch.checkpoint())
    await batch.close()
    const next = owner('retry', 2, 2)
    refused(await api.openExecutionBatch(source, { resume }), 'generation')
    refused(await api.openExecutionBatch(seriesSource([owner('retry', 3, 2)]), { resume }), 'snapshot')
    const corrupt = structuredClone(resume)
    corrupt.sessions[0].lastSeq++
    refused(await api.openExecutionBatch(seriesSource([next]), { resume: corrupt }), 'snapshot')
    const restored = await open(seriesSource([next]), { resume, ...parallel(pool) })
    refused(await restored.advance([request(input, 2)]), 'generation')
    assert.equal((await run(restored, request(next, 2))).publication, 1)
    assert.deepEqual((await run(restored, request(next, 2))).rows[0].outputs, [33])
    await restored.close()
  })

  test('X3/X5 • the lane rejects forged B and stale A completions, including after disposal', () => {
    const { document, registry, sessions } = seriesSource([owner('a')])
    let discards = 0
    const session = take(
      take(compileExecution(document, registry)).open({
        scope: sessions[0].scope,
        sources: {},
        initial: {},
        authorize: (_, w) => ok({ [w.writes[0]]: w.writes[0] }),
        prepare: () => ({ status: 'pending' }),
        discard: () => discards++,
        commit: () => {
          throw Error('early commit')
        },
      }),
    )
    const ticket = take(session.advance(request(sessions[0]))).pending[0]
    const result = { status: 'ready', outputs: [] }
    refused(
      session.complete({ ticket: { ...ticket, path: ['series', 'right'] }, result }),
      'staleCompletion',
    )
    refused(session.complete({ ticket: { ...ticket, attempt: 2 }, result }), 'staleCompletion')
    session.dispose()
    session.dispose()
    assert.equal(discards, 1)
    refused(session.complete({ ticket, result }), 'closed')
  })

  test('X5 • stop publishes A only and a blocked owner cannot retry or save', async (t) => {
    const pool = root(t)
    for (const name of ['stop', 'blocked']) {
      const input = owner(name, -1)
      const batch = await open(seriesSource([input]), parallel(pool, 'prepare', 2))
      const {
        rows: [{ outputs, report }],
      } = await run(batch, request(input))
      assert.deepEqual(outputs, [])
      assert.equal(report.stopped, name === 'stop')
      assert.equal(report.notices[0].turn.length, name === 'stop' ? 1 : 2)
      assert.equal(report.notices[0].receipt.status, name === 'stop' ? 'committed' : 'failed')
      refused(await batch.advance([request(input, 2)]), 'request')
      if (name === 'blocked') refused(await batch.checkpoint(), 'pending')
      await batch.close()
    }
  })

  test('X6 • validate the last row before any computation, publish C/B/A and retry just B', async (t) => {
    const pool = root(t)
    const [a, b, c] = [owner('a'), owner('retry'), owner('c', 4)]
    for (const opts of [serial, parallel(pool), parallel(pool, 'sessions', 2)]) {
      const batch = await open(seriesSource([a, b, c]), opts)
      const invalid = [request(c), request(b), { ...request(a), through: 1 }]
      refused(await batch.advance(invalid), 'request')
      assert.equal(batch.execution().lastPublished, 0)
      assert.deepEqual(
        take(await batch.checkpoint()).sessions.map((s) => s.lastSeq),
        [0, 0, 0],
      )
      const first = await run(batch, request(c), request(b), request(a))
      assert.deepEqual(
        first.rows.map((r) => [r.scope.id, r.outputs]),
        [
          ['c', [39]],
          ['retry', []],
          ['a', [27]],
        ],
      )
      assert.deepEqual((await run(batch, request(b))).rows[0].outputs, [27])
      assert.deepEqual(
        take(await batch.checkpoint()).sessions.map((s) => s.lastSeq),
        [1, 1, 1],
      )
      await batch.close()
      assert.deepEqual(pool.inspect(), empty)
    }
  })

  test('X7 • preflight cancellation keeps the batch usable and a racing call cannot queue', async (t) => {
    const pool = root(t)
    for (const action of ['abort', 'close', 'root']) {
      const input = owner('wait')
      const batch = await open(seriesSource([input]), parallel(pool, 'prepare', 2))
      const control = new AbortController()
      refused(await batch.advance([request(input)], { signal: AbortSignal.abort() }), 'cancelled')
      assert.equal(batch.execution().state, 'open')
      const pending = batch.advance([request(input)], control)
      refused(await batch.advance([request(input)]), 'busy')
      refused(await batch.checkpoint(), 'busy')
      if (action === 'abort') control.abort()
      if (action === 'close') await Promise.all([batch.close(), batch.close()])
      if (action === 'root') await pool.close()
      refused(await pending, 'cancelled')
      assert.equal(batch.execution().lastPublished, 0)
      refused(await batch.advance([request(input)]), 'closed')
      await batch.close()
      assert.deepEqual(pool.inspect(), empty)
    }
  })

  test('X7 • abort at the last owner callback wins, abort after publication cannot retract results', async (t) => {
    const pool = root(t)
    for (const early of [false, true]) {
      const control = new AbortController()
      const adapter = seriesAdapter()
      const root = take(
        createExecutionHost([
          {
            ...adapter,
            prepare(job, result) {
              if (early && job.work === 'total') control.abort()
              return adapter.prepare(job, result)
            },
          },
        ]),
      )
      const input = owner('normal')
      const batch = take(
        await root.openExecutionBatch(seriesSource([input]), parallel(pool, 'prepare', 1)),
      )
      const result = await batch.advance([request(input)], control)
      control.abort()
      if (early) refused(result, 'cancelled')
      else assert.equal(take(result).publication, 1)
      assert.equal(batch.execution().lastPublished, early ? 0 : 1)
      await batch.close()
    }
  })

  test('X7 • duplicate rows, foreign turns, wrong sizes, forged headers and worker loss never publish', async (t) => {
    const pool = root(t)
    for (const mode of ['duplicate', 'foreign', 'size', 'forged', 'exit']) {
      const sessions = mode === 'duplicate' ? [owner(mode), owner('b')] : [owner(mode)]
      const split = mode === 'size' || mode === 'forged'
      const batch = await open(seriesSource(sessions), parallel(pool, split ? 'prepare' : 'sessions'))
      const result = await batch.advance(sessions.map((s) => request(s)))
      refused(result, mode === 'exit' ? 'workerLost' : 'workerProtocol')
      assert.equal(batch.execution().state, 'faulted')
      assert.equal(batch.execution().lastPublished, 0)
      refused(await batch.checkpoint(), 'closed')
      await batch.close()
      assert.deepEqual(pool.inspect(), empty)
    }
  })

  test('X8 • explicit placements agree for every terrain sample, turn, published aggregate and checkpoint', async (t) => {
    const pool = root(t, 4)
    const { fields } = await import('../packages/rendering/src/features/field/fields.ts')
    const { gridOf } = await import('../packages/rendering/src/features/field/raster.ts')
    const { rasterizeField } = await import('../packages/rendering/src/features/field/evaluate.ts')
    const grid = (id, n, seq, first) => {
      const seed = 10_000 * id + 2 * seq + Number(!first)
      const size = 8 * (n - 1)
      return rasterizeField(
        fields.fbm({ seed, size: first ? 960 : 360, octaves: 5 }),
        gridOf({ size: [size, size], spacing: 8 }),
      ).data
    }
    const expected = (input, seq) => {
      const { id, n } = input.config
      const a = grid(id, n, seq, true),
        b = grid(id, n, seq, false)
      const samples = Array.from(a, (x, i) => 60 * x + 22 * b[i])
      return [samples.reduce((a, b) => a + b, 0), Math.min(...samples), Math.max(...samples)]
    }
    for (const [count, n] of [
      [4, 32],
      [1, 64],
    ]) {
      const sessions = Array.from({ length: count }, (_, i) => owner('terrain' + i, { id: i, n }))
      const source = terrainExecution(sessions)
      const observations = []
      const api = take(
        createExecutionHost([
          {
            ...terrainAdapter,
            validateResult(step, values) {
              if (step.work !== 'combine') {
                const { id, n } = step.config
                const actual = values.value
                const expected = grid(id, n, step.seq, step.work === 'hills')
                observations.push({ id, work: step.work })
                assert.deepEqual(new Uint8Array(actual.buffer), new Uint8Array(expected.buffer))
              }
              return terrainAdapter.validateResult(step, values)
            },
          },
        ]),
      )
      const cases =
        count === 1
          ? [serial, parallel(pool, 'prepare', 1), parallel(pool, 'prepare', 2)]
          : [serial, parallel(pool), parallel(pool, 'sessions', 2), parallel(pool, 'sessions', 4)]
      let oracle
      for (const opts of cases) {
        observations.length = 0
        const batch = take(await api.openExecutionBatch(source, opts))
        const reports = []
        try {
          for (const seq of [1, 2]) {
            const report = await run(batch, ...sessions.map((s) => request(s, seq, 'author')))
            assert.deepEqual(
              report.rows.map((r) => r.outputs),
              sessions.map((s) => [expected(s, seq)]),
            )
            reports.push(report)
          }
          if (opts.placement !== 'sessions') assert.equal(observations.length, 4 * count)
          const saved = take(await batch.checkpoint())
          if (!oracle) oracle = { reports, saved }
          else assert.deepEqual({ reports, saved }, oracle)
        } finally {
          await batch.close()
        }
        assert.deepEqual(pool.inspect(), empty)
      }
    }
  })

  test('X8 • auto stays serial for unspecified deployments and unapproved profiles', async (t) => {
    const pool = root(t, 4)
    const sessions = Array.from({ length: 4 }, (_, i) => owner('terrain' + i, { id: i, n: 32 }))
    const source = terrainExecution(sessions)
    const profile = {
      kind: 'sessions',
      version: 1,
      reportId: 'untrusted',
      environment: 'chrome',
      build: 'development',
      source,
      observation: 'all',
      workers: 4,
    }
    for (const options of [
      {},
      { pool },
      { pool, profile },
      { pool, profile: { ...profile, environment: 'other' } },
      { pool, profile: { ...profile, observation: 'last' } },
      { pool, profile: { ...profile, workers: 2 } },
      { pool, profile: { ...profile, source: terrainExecution([owner('other', { id: 1, n: 32 })]) } },
    ]) {
      const batch = await open(source, options)
      const selection = batch.execution()
      assert.equal(selection.requested, 'auto')
      assert.equal(selection.selected, 'serial')
      assert.equal(
        selection.reason,
        !options.pool ? 'no-pool' : options.profile ? 'profile-mismatch' : 'unmeasured',
      )
      assert.deepEqual(pool.inspect(), empty)
      await batch.close()
    }
  })

  test('C2/X8 • only an approved deployment can use all four free slots, and failed installation is atomic', async (t) => {
    const { executionHostForDeployment } = await import('../packages/engine/src/execution/batch.ts')
    const pool = root(t, 4)
    const deployment = { environment: 'Chrome test device, isolated', observation: 'all' }
    const sessions = ['normal', 'b', 'c', 'd'].map((id, i) => owner(id, i))
    const source = seriesSource(sessions)
    const mismatch = seriesSource([sessions[0], owner('mismatch'), ...sessions.slice(2)])
    const profile = {
      ...deployment,
      kind: 'sessions',
      version: 1,
      reportId: 'verified',
      build: 'test',
      source,
      workers: 4,
    }
    const other = { ...profile, source: mismatch, reportId: 'bad-entry' }
    const installed = { ...deployment, platform: 'chrome', build: 'test', approved: [profile, other] }
    const measured = take(executionHostForDeployment([seriesAdapter()], installed))
    const options = { mode: 'auto', pool, profile, deployment }
    const approved = take(await measured.openExecutionBatch(source, options))
    assert.equal(approved.execution().reason, 'measured')
    assert.equal(pool.inspect().used, 4)
    const fallback = take(await measured.openExecutionBatch(source, options))
    assert.equal(fallback.execution().selected, 'serial')
    assert.equal(fallback.execution().reason, 'busy')
    refused(await measured.openExecutionBatch(source, parallel(pool, 'sessions', 2)), 'workerBusy')
    assert.deepEqual(
      await run(approved, ...sessions.map((s) => request(s))),
      await run(fallback, ...sessions.map((s) => request(s))),
    )
    assert.deepEqual(take(await approved.checkpoint()), take(await fallback.checkpoint()))
    await fallback.close()
    assert.equal(pool.inspect().used, 4)
    await approved.close()
    assert.deepEqual(pool.inspect(), empty)
    for (const [api, input, change] of [
      [host, source, {}],
      [
        take(executionHostForDeployment([seriesAdapter()], { ...installed, platform: 'node' })),
        source,
        {},
      ],
      [measured, source, { pool: root(t, 2) }],
      [measured, source, { deployment: { ...deployment, observation: 'last' } }],
      [measured, source, { profile: { ...profile, build: 'stale' } }],
      [measured, source, { profile: { ...profile, reportId: 'other' } }],
      [measured, seriesSource(sessions.toReversed()), {}],
      [measured, seriesSource([owner('normal', -0), ...sessions.slice(1)]), {}],
    ]) {
      const batch = take(await api.openExecutionBatch(input, { ...options, ...change }))
      assert.equal(batch.execution().reason, 'profile-mismatch')
      assert.equal(batch.execution().selected, 'serial')
      await batch.close()
    }
    const failed = take(await measured.openExecutionBatch(mismatch, { ...options, profile: other }))
    assert.deepEqual(pool.inspect(), empty)
    assert.equal(failed.execution().reason, 'incompatible')
    assert.equal((await run(failed, ...mismatch.sessions.map((s) => request(s)))).rows.length, 4)
    await failed.close()
  })
}
