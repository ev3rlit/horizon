import { createCpuPool } from '../packages/engine/src/cpu/internal.js'
import { responder } from '../packages/engine/src/cpu/endpoint.js'
import { decode, encode, type Header } from '../packages/engine/src/cpu/wire.js'
import {
  clock,
  component,
  entity,
  event,
  game,
  increment,
  matching,
  payload,
  runtime,
  system,
  when,
  world,
} from '../packages/engine/src/public.js'
import {
  asWorldPool,
  compileWorlds,
  residentWorker,
  worldLimitsSchema,
  type WorldPool,
} from '../packages/engine/src/worlds/index.js'
import type { Packet } from '../packages/engine/src/worlds/resident-worker.js'

const MiB = 1024 * 1024
// Independent constants from the acceptance contract. Do not derive them from
// the implementation under test.
const maxima = {
  pendingRequests: 64,
  pendingBytes: 8 * MiB,
  batchBytes: MiB,
  maxChunkBytes: MiB,
  requestBytes: 8 * MiB,
  replyBytes: 8 * MiB,
  installBytes: 16 * MiB,
  checkpointBytes: 32 * MiB,
  checkpointInterval: 64,
  journalBytes: 8 * MiB,
  attemptsPerPacket: 4096,
  managedBytes: 256 * MiB,
  timeoutMs: 30000,
}
const plan = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'Clock',
      clock: { source: 'manual', hz: 60 },
      game: game(entity('Counter', component('n', 1))),
    },
  ],
})

// Use the product codec and endpoint. A recording port gives the exact
// packet sizes and boundaries without inferring them from elapsed time.
function recorder() {
  const events: { packet: Packet; sent: number; received: number }[] = []
  const installChunks: number[] = []
  let drop = false
  const root = createCpuPool(1, 128 * MiB, (_, receive, fail) => {
    const handle = residentWorker()
    const deliver = responder(
      {
        resident: async (data, slot) => {
          const result = await handle(data, slot)
          events.push({ packet: data as Packet, sent: encode(data).size, received: encode(result).size })
          return result
        },
      },
      (data) => {
        if (drop) {
          drop = false
          return
        }
        receive(structuredClone(data))
      },
    )
    return {
      send(raw) {
        const { header, chunk } = raw as { header: Header; chunk?: Uint8Array }
        if (header.phase === 'install' && chunk) installChunks.push(chunk.byteLength)
        void deliver(structuredClone(raw)).catch(fail)
      },
      async terminate() {},
    }
  })
  const pool = asWorldPool(root)
  return {
    pool,
    events,
    installChunks,
    drop: () => {
      drop = true
    },
    async close() {
      await pool.close()
      await root.close()
    },
  }
}

export function residentLimitCases(
  test: (name: string, run: () => Promise<void>) => void,
  assert: typeof import('node:assert/strict'),
  openWorldPool: (size: number) => WorldPool,
) {
  test('R2 all declared maxima and one additional byte, request, attempt, interval or millisecond', async () => {
    assert.deepEqual(worldLimitsSchema.parse(maxima), maxima)
    for (const [name, n] of Object.entries(maxima)) {
      const bad = { ...maxima, [name]: n + 1 }
      const result = worldLimitsSchema.safeParse(bad)
      assert(!result.success, name)
      assert.deepEqual(result.error.issues[0].path, [name])
      await assert.rejects(plan.createAsync({ limits: bad }))
    }
    const live = await plan.createAsync({ limits: maxima })
    try {
      const active = live.list()
      const pending = Array.from({ length: 64 }, () => live.list())
      assert.equal(live.execution().pending, 65)
      await assert.rejects(live.list(), /world.workerCapacity/)
      await Promise.all([active, ...pending])
      assert.equal(live.execution().pending, 0)
    } finally {
      await live.close()
    }
    // The pending request must never execute. It is cancelled by close after
    // admission, so the result distinguishes queue pressure from game parsing.
    for (const extra of [0, 1]) {
      const host = await plan.createAsync()
      const active = host.list()
      const data = 'a'.repeat(8 * MiB - encode(['', 'A']).size + extra)
      const check = assert.rejects(
        host.restore(data, 'A'),
        extra ? /world.workerCapacity/ : /world.closed/,
      )
      assert.equal(host.execution().pending, extra ? 1 : 2)
      await Promise.all([active, check, host.close()])
      assert.equal(host.execution().bytes, 0)
    }
  })
  test('R2 measured resident packets at the allowance and one byte over, with real owner rollback', async () => {
    const port = recorder()
    const sample = await plan.createAsync({ mode: 'parallel', pool: port.pool })
    try {
      await sample.instantiate('Clock', 'A')
      await sample.checkpoint()
    } finally {
      await sample.close()
      await port.close()
    }
    const install = port.events.find((e) => e.packet.phase === 'install')!
    const run = port.events.find((e) => e.packet.phase === 'run')!
    const checkpoint = port.events.find((e) => e.packet.phase === 'checkpoint')!
    assert(install.packet.phase === 'install' && run.packet.phase === 'run')
    const sizes = {
      installBytes: install.sent,
      requestBytes: run.sent,
      replyBytes: run.received,
      checkpointBytes: checkpoint.received,
      journalBytes: encode({ rows: run.packet.rows, saved: run.packet.saved }).size,
      managedBytes: 2 * encode(install.packet.source).size + install.sent,
    }
    const pool = openWorldPool(1)
    try {
      for (const [key, n] of Object.entries(sizes))
        for (const extra of [0, 1]) {
          const open = plan.createAsync({ pool, mode: 'parallel', limits: { [key]: n - extra } })
          const opening = key === 'installBytes' || key === 'managedBytes'
          if (extra && opening) {
            await assert.rejects(open, /world.workerCapacity/)
            continue
          }
          const live = await open
          try {
            if (opening) continue
            const create = live.instantiate('Clock', 'A')
            if (extra && key !== 'checkpointBytes') {
              await assert.rejects(create, /world.workerCapacity/)
              assert.equal(live.execution().lastPublished, 0)
              assert.deepEqual(await live.list(), [])
              continue
            }
            const h = await create
            if (key === 'checkpointBytes') {
              if (extra) await assert.rejects(live.checkpoint(), /world.workerCapacity/)
              else assert((await live.checkpoint()).data.byteLength > 0)
            }
            assert.equal((await live.list())[0], h)
          } finally {
            await live.close()
          }
        }
    } finally {
      await pool.close()
    }
    for (const extra of [0, 1]) {
      const recorderPort = recorder()
      const live = await plan.createAsync({
        mode: 'parallel',
        pool: recorderPort.pool,
        limits: { maxChunkBytes: install.sent - extra },
      })
      try {
        assert.deepEqual(recorderPort.installChunks, extra ? [install.sent - 1, 1] : [])
      } finally {
        await live.close()
        await recorderPort.close()
      }
    }
  })
  test('R2 checkpoints charge only the image as commit and tick numbers grow', async () => {
    const pool = openWorldPool(1)
    const expected = new Map<number, Uint8Array>()
    try {
      for (const chunk of [0, MiB, 97]) {
        const live = await plan.createAsync(
          chunk ? { mode: 'parallel', pool, limits: { maxChunkBytes: chunk } } : { mode: 'serial' },
        )
        try {
          const h = await live.instantiate('Clock', 'A')
          await live.start(h)
          let overhead: number | undefined
          for (let commit = 3; commit <= 13; commit++) {
            await live.step(h)
            if (commit < 9) continue
            const saved = await live.checkpoint()
            const record = decode([saved.data.slice(4)]) as { commit: number; images: unknown[] }
            assert.equal(record.commit, commit)
            assert.equal(record.images.length, 1)
            const fixed = live.execution().bytes - encode(record.images[0]).size
            overhead ??= fixed
            assert.equal(fixed, overhead)
            if (!chunk) expected.set(commit, saved.data)
            else assert.deepEqual(saved.data, expected.get(commit))
          }
        } finally {
          await live.close()
        }
      }
    } finally {
      await pool.close()
    }
  })
  test('R2 4096 attempts, a split 4097th attempt, automatic checkpoint at 64, and packet expiry', async () => {
    const port = recorder()
    const live = await plan.createAsync({
      mode: 'parallel',
      pool: port.pool,
      limits: { timeoutMs: 100 },
    })
    try {
      const h = await live.instantiate('Clock', 'A')
      await live.start(h)
      await live.step(h, 4096)
      await live.step(h, 4097)
      assert.equal((await live.inspect(h)).steps, 8193)
      const calls = port.events.flatMap(({ packet }) => (packet.phase === 'run' ? packet.rows : []))
      assert.deepEqual(
        calls.filter((c) => c.op === 'step' || c.op === 'manualSlice').map((c) => [c.op, c.args.at(-1)]),
        [
          ['step', 4096],
          ['manualSlice', 4096],
          ['manualSlice', 1],
        ],
      )
      for (let n = 4; n < 64; n++) await live.setVisible(h, n % 2 === 1)
      assert.equal(live.execution().lastPublished, 64)
      assert(!port.events.some((e) => e.packet.phase === 'checkpoint'))
      await live.setVisible(h, false)
      assert.deepEqual(
        port.events.filter((e) => e.packet.phase === 'checkpoint').map((e) => e.packet.baseCommit),
        [64],
      )
      port.drop()
      await assert.rejects(live.step(h), /world.workerTimeout/)
      assert.equal(live.execution().lastPublished, 65)
      assert.equal((await live.inspect(h)).steps, 8193)
    } finally {
      await live.close()
      await port.close()
    }
  })
  test('R2 the owner honors the exact broadcast working set and falls back one byte below', async () => {
    const definition = world.define(
      'Grid',
      clock.manual(1),
      Array.from({ length: 32 }, (_, i) => entity('Cell' + i, component('x', 0))),
      system('Input', matching('x'), when(event('add'), increment('x', payload()))),
    )
    const linked = runtime.compile(runtime.define(definition, world.instance('A', 'Grid')), {
      optimizations: { batchBroadcast: true },
    })
    const pool = openWorldPool(1),
      target = world.ref('A')
    try {
      for (const extra of [0, 1]) {
        const live = await runtime.runAsync(linked, {
          mode: 'parallel',
          pool,
          limits: { batchBytes: 32 * 8 - extra },
        })
        try {
          for (const operation of [event.post(target, 'add', 1), world.step(target)])
            assert((await live.dispatch({ verb: 'execute', operation })).ok)
          const result = await live.dispatch({ verb: 'query', query: world.profile(target) })
          assert(result.ok)
          const { broadcasts } = result.value as {
            broadcasts: { last: string; peakBytes: number; excluded?: { reason: string } }
          }
          assert.equal(broadcasts.last, extra ? 'scalar' : 'batch')
          assert.equal(broadcasts.peakBytes, extra ? 0 : 256)
          if (extra) assert.equal(broadcasts.excluded?.reason, 'capacity')
        } finally {
          await live.close()
        }
      }
    } finally {
      await pool.close()
    }
  })
}
