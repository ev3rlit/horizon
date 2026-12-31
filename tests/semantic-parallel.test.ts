import { test } from 'node:test'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { isMainThread } from 'node:worker_threads'
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import * as execution from 'everlight-engine/execution'
import * as input from 'everlight-engine/input'
import * as pattern from 'everlight-engine/pattern'
import * as device from 'everlight-engine/device'

import type { Result } from 'everlight-engine/result'

function take<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
if (!isMainThread) {
  node.serveNodeCpuWorker(
    { execution: execution.executionWorker([input.executionAdapter]) },
    cpu.reuse(),
  )
} else {
  const jump = input.action('Jump', { type: 'boolean' })
  const sprint = input.action('Sprint', { type: 'boolean' })
  const document = input.define({
    actions: [jump, sprint],
    contexts: [
      input.context('Character', {
        mappings: [
          input.bind('jump', device.keyboard('Space'), jump, pattern.pressed()),
          input.bind('sprint', device.keyboard('ShiftLeft'), sprint, pattern.hold({ ms: 200 })),
        ],
      }),
    ],
  })
  const key = (atUs: number, sequence: number, value: boolean) => ({
    sourceId: 'key',
    sourceEpoch: 1,
    channel: 'keyboard.Space',
    atUs,
    sequence,
    value,
  })
  const samples = [
    { ...key(0, 1, true), channel: 'keyboard.ShiftLeft' },
    key(1000, 2, true),
    key(3000, 3, false),
    key(5000, 4, true),
    key(7000, 5, false),
    { ...key(200000, 6, false), channel: 'keyboard.ShiftLeft' },
  ]
  const lanes: input.Lane[] = ['A', 'B'].map((scope) => ({
    scope,
    seed: 17,
    document,
    samples,
    throughUs: 250000,
  }))
  const adapters = execution.adapters(input.executionAdapter)
  const serial = execution.policy(cpu.serial())
  const fixed = (hz: number) => Array.from({ length: hz / 4 }, (_, i) => Math.ceil(((i + 1) * 1e6) / hz))
  test('I24 fixed 60/120 Hz and event-driven sessions retain I02 sequence and I05 inclusive deadline', async () => {
    const host = execution.host(undefined, adapters)
    try {
      const reference = take(await input.batch(host, lanes, serial))
      assert.equal(reference.rows.length, 2)
      for (const row of reference.rows) {
        assert.deepEqual(
          row.events.filter((e) => e.actionId === 'Jump' && e.phase === 'triggered').map((e) => e.atUs),
          [1000, 5000],
        )
        assert.deepEqual(
          row.events.filter((e) => e.actionId === 'Sprint').map((e) => [e.atUs, e.phase]),
          [
            [0, 'started'],
            [200000, 'triggered'],
            [200000, 'completed'],
          ],
        )
        assert.equal(row.states.Sprint.active, false)
        assert.equal(row.draws.length, 3)
        assert.ok(row.mappings.length > 0)
      }
      assert.notDeepEqual(reference.rows[0].draws, reference.rows[1].draws)
      for (const cutsUs of [fixed(60), fixed(120), [0, 1000, 3000, 5000, 7000, 200000]]) {
        const rows = take(
          await input.batch(
            host,
            lanes.map((lane) => ({ ...lane, cutsUs, full: true })),
            serial,
          ),
        ).rows
        assert.deepEqual(rows, reference.rows)
      }
    } finally {
      await host.close()
    }
  })
  test(
    'I24 fresh and reused CPU workers match serial causes, consumption and seeded draws',
    { skip: availableParallelism() < 3 && 'Two allocatable workers required' },
    async () => {
      const host = execution.host(
        undefined,
        node.workers(new URL(import.meta.url), cpu.reuse()),
        adapters,
      )
      try {
        const expected = take(await input.batch(host, lanes, serial))
        const work = lanes.map((l) => ({ ...l, cutsUs: fixed(120) }))
        const policy = execution.policy(cpu.parallel(), cpu.limit(2))
        for (const launched of [2, 0]) {
          const actual = take(await input.batch(host, work, policy))
          assert.deepEqual(actual.rows, expected.rows)
          assert.equal(actual.decision.actual, 2)
          assert.equal(actual.decision.activeSlots, 2)
          assert.equal(actual.decision.launched, launched)
          assert.equal(actual.decision.reused, 2 - launched)
          assert.equal(actual.decision.fallback, undefined)
          assert.deepEqual(Object.values(actual.workPerSlot), [1, 1])
          assert.equal(host.inspect().used, 0)
        }
        for (const seed of [17, 0x5eed05]) {
          const worlds = lanes.map((lane) => ({ ...lane, seed }))
          const reference = take(await input.batch(host, worlds, serial))
          if (seed !== 17) assert.notDeepEqual(reference.rows[0].draws, expected.rows[0].draws)
          for (const cutsUs of [undefined, fixed(60), fixed(120)]) {
            for (const full of [false, true]) {
              const trial = worlds.map((l) => ({ ...l, full, ...(cutsUs ? { cutsUs } : {}) }))
              const local = take(await input.batch(host, trial, serial))
              const parallel = take(await input.batch(host, trial, policy))
              assert.deepEqual(local.rows, reference.rows)
              assert.deepEqual(parallel.rows, reference.rows)
              assert.equal(parallel.decision.launched, 0)
              assert.equal(parallel.decision.reused, 2)
              assert.deepEqual(Object.values(parallel.workPerSlot), [1, 1])
            }
          }
        }
      } finally {
        await host.close()
      }
    },
  )
  test('I24 invalid lanes cannot publish a successful sibling, and admission failures release the host', async () => {
    const host = execution.host(undefined, adapters)
    try {
      for (const lane of [
        { ...lanes[1], cutsUs: [20, 10] },
        { ...lanes[1], samples: [{ ...samples[0], channel: 'text.Commit', value: 'synthetic' }] },
        { ...lanes[1], samples: [{ ...samples[0], value: 3 }] },
      ]) {
        const trial = await input.batch(host, [lanes[0], lane], serial)
        assert.equal(trial.ok, false)
        assert.equal(host.inspect().used, 0)
      }
    } finally {
      await host.close()
    }
  })
  test('I24 interpolation needs a closed bracket, held input and ordered deltas have separate semantics', () => {
    const values = [
      { atUs: 0, value: 0 },
      { atUs: 10000, value: 1 },
    ]
    assert.equal(input.resample(values, 5000, 'linear'), 0.5)
    assert.equal(input.resample(values, 5000, 'hold'), 0)
    assert.throws(() => input.resample(values.slice(0, 1), 5000, 'linear'), /bracket/)
    const deltas = [
      { atUs: 0, value: 2 },
      { atUs: 0, value: 3 },
      { atUs: 1, value: -1 },
    ]
    assert.equal(input.resample(deltas, 1, 'delta'), 4)
    assert.equal(input.resample(deltas, 0, 'hold'), 3)
    assert.equal(input.resample(deltas, 1, 'delta', 0), -1)
  })
}
