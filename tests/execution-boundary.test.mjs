import assert from 'node:assert/strict'
import test from 'node:test'
import { createExecutionHost } from 'everlight-engine/execution'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.ts'

function take(result) {
  assert.equal(result.ok, true, JSON.stringify(result.error))
  return result.value
}

const owner = (generation = 1, config = -0) => ({ scope: { id: 'sample', generation }, config })
const next = (seq, generation = 1) => ({
  scope: owner(generation).scope,
  clock: 'sample',
  through: seq * 1_000_000,
  seq,
  cuts: {},
  inputs: [],
})

test('Execution registrations, ownership and snapshots are detached, including the sign of zero', async () => {
  const adapter = seriesAdapter()
  const host = take(createExecutionHost([adapter]))
  const source = seriesSource([owner()], adapter)
  const batch = take(await host.openExecutionBatch(source))
  try {
    adapter.compute = () => {
      throw Error('mutated adapter was used')
    }
    source.sessions[0].config = 900
    source.sessions[0].scope.id = 'rebound'
    source.document.root.children.length = 0
    const request = next(1)
    const publication = take(await batch.advance([request]))
    request.scope.id = 'changed'
    const row = publication.rows[0]
    assert.deepEqual(row.outputs, [15])
    assert.equal(row.report.notices[0].turn[0].ticket.scope.id, 'sample')
    const resume = take(await batch.checkpoint())
    assert.equal(Object.is(resume.sessions[0].config, -0), true)
    assert.throws(() => {
      resume.sessions[0].snapshot.state.clocks[0].position = 0
    }, TypeError)
    const mismatch = await host.openExecutionBatch(seriesSource([owner(2, +0)]), { resume })
    assert.equal(mismatch.error.code, 'execution.snapshot')
    const damaged = structuredClone(resume)
    damaged.sessions[0].snapshot.state.clocks[0].history[0][0].revision++
    const malformed = await host.openExecutionBatch(seriesSource([owner(2)]), { resume: damaged })
    assert.equal(malformed.error.code, 'execution.snapshot')
    const restored = take(await host.openExecutionBatch(seriesSource([owner(2)]), { resume }))
    try {
      const row = take(await restored.advance([next(2, 2)])).rows[0]
      assert.deepEqual(row.outputs, [21])
      assert.equal(row.report.notices[0].turn[0].ticket.attempt, 1)
    } finally {
      await restored.close()
    }
  } finally {
    await batch.close()
  }
})

test('Malformed requests and controls cannot poison the active boundary', async () => {
  const host = take(createExecutionHost([seriesAdapter()]))
  const batch = take(await host.openExecutionBatch(seriesSource([owner()])))
  try {
    for (const item of [
      { channel: 'external' },
      { maxTurns: 0 },
      { maxTurns: 2 },
      { cuts: { bad: {} } },
      { inputs: [{}] },
      { clock: 'view' },
      { seq: 0 },
      { through: 0 },
    ]) {
      const result = await batch.advance([{ ...next(1), ...item }])
      assert.equal(result.error.code, 'execution.request')
      assert.equal(batch.execution().lastPublished, 0)
    }
    const response = await batch.advance([next(1)], { signal: {} })
    assert.equal(response.error.code, 'execution.request')
    assert.equal(batch.execution().state, 'open')
    assert.equal(take(await batch.advance([{ ...next(1), maxTurns: 1 }])).publication, 1)
  } finally {
    await batch.close()
  }
})

test('Only finite declarative configuration is admitted and getters never run', async () => {
  const host = take(createExecutionHost([seriesAdapter()]))
  let reads = 0
  for (const config of [
    NaN,
    Infinity,
    () => 1,
    new URL('file:///entry.mjs'),
    {
      get run() {
        reads++
        return 1
      },
    },
  ]) {
    const result = await host.openExecutionBatch(seriesSource([owner(1, config)]))
    assert.equal(result.error.code, 'declaration.value')
    assert.deepEqual(result.error.path.slice(0, 3), ['sessions', 0, 'config'])
  }
  assert.equal(reads, 0)
})

test('A stopped clock checkpoints exactly its committed prefix and stays stopped on resume', async () => {
  const adapter = seriesAdapter()
  const original = adapter.prepare
  adapter.prepare = (job, result) => {
    const prepared = original(job, result)
    return job.ticket.run === 2 && job.work === 'left' ? { ...prepared, stop: true } : prepared
  }
  const host = take(createExecutionHost([adapter]))
  const batch = take(await host.openExecutionBatch(seriesSource([owner()])))
  try {
    take(await batch.advance([next(1)]))
    assert.equal(take(await batch.advance([next(2)])).rows[0].report.stopped, true)
    const resume = take(await batch.checkpoint())
    const restored = take(await host.openExecutionBatch(seriesSource([owner(2)]), { resume }))
    try {
      assert.equal((await restored.advance([next(3, 2)])).error.code, 'execution.request')
      assert.equal(take(await restored.checkpoint()).sessions[0].lastSeq, 2)
    } finally {
      await restored.close()
    }
  } finally {
    await batch.close()
  }
})

test('Equal rational grids need not be written with the same count and window', async () => {
  const host = take(createExecutionHost([seriesAdapter()]))
  const source = seriesSource([owner()])
  source.document.root.children[1].when = { kind: 'frequency', count: 2, window: 2 }
  const batch = take(await host.openExecutionBatch(source))
  try {
    assert.deepEqual(take(await batch.advance([next(1)])).rows[0].outputs, [15])
  } finally {
    await batch.close()
  }
  source.document.root.children[1].when.count = 4
  assert.equal((await host.openExecutionBatch(source)).error.code, 'execution.unsupported')
})
