// node --import tsx tests/world-hosting/worker-bench.ts [rooms=2] [clients per room=2] [workers=2] [rounds=5] [warmups=1]
import assert from 'node:assert/strict'
import { cpus, release } from 'node:os'
import { compileDomain } from '../../packages/engine/src/domains'
import { playClient, startPlayServer } from '../../packages/engine/src/hosting/server'
import {
  roomWorkers,
  type ResidentRoom,
  type WorkerRoom,
  type RoomWorkers,
} from '../../packages/engine/src/hosting/workers'
import { stock, cash, items, trading } from '../network-counter'
import { take } from './h2-fixed'
import { meteredFetch } from './measure/traffic'
import { openWorkerRoom } from './worker-game'

const [rooms = 2, clients = 2, workers = 2, rounds = 5, warmups = 1] = process.argv.slice(2).map(Number)
for (const n of [rooms, clients, workers, rounds, warmups]) assert.ok(Number.isSafeInteger(n) && n >= 1)
assert.ok(
  workers <= Math.min(16, rooms) && rooms <= 64 && clients <= 8 && rounds <= 100 && warmups <= 100,
)
const budget = { maxSteps: 12, pending: 64, outputs: 64 }
const limits = { p95Ms: 50, deadlineMs: 100, maxMissRate: 0.05, rssMiB: 1024 }
const workload = { rooms, clients, workers, rounds, warmups, seed: 71, limits }
const environment = {
  node: process.version,
  os: process.platform,
  release: release(),
  arch: process.arch,
  cpu: cpus()[0].model,
}
const names = Array.from({ length: rooms }, (_, i) => 'Shop' + i)
const plan = compileDomain(trading)
const fields = [stock, cash, items]
const elapsed = (start: number) => performance.now() - start

function reference(id: number, latencies: number[]) {
  const d = plan.create({ seed: workload.seed })
  const states: number[][] = [],
    outputs: number[] = []
  try {
    for (const end of [8333, 16667]) {
      const start = performance.now()
      const amount = end === 8333 ? (id % 2 === 0 ? 1 : 3) : d.run.read(cash) >= 12 ? 2 : 1
      const receipt = take(d.act('buy', amount))
      d.run.advanceToTick(end)
      outputs.push(...receipt.outputs.map((o) => Number(o.value)))
      states.push(fields.map((f) => d.run.read(f)))
      latencies.push(elapsed(start))
    }
    return { states, outputs }
  } finally {
    d.run.dispose()
  }
}
const expected = names.map((_, i) => reference(i, []))

async function hosted(pool: RoomWorkers | undefined, latencies: number[]) {
  const owners = new Map<string, WorkerRoom | ResidentRoom>()
  const server = take(
    await startPlayServer({
      types: {
        store: async (roomId) => {
          const spec = { roomId, type: 'store', recovery: 'volatile', mode: 'create' } as const
          const r = pool ? await pool.open(spec) : await openWorkerRoom(spec, { budget, nowUs: () => 0 })
          if (r.ok) owners.set(roomId, r.value)
          return r
        },
      },
    }),
  )
  const bytes = { sent: 0, received: 0 }
  const transport = meteredFetch(bytes)
  try {
    await Promise.all(
      names.map(async (roomId, index) => {
        take(await server.create({ requestId: roomId, roomId, type: 'store' }))
        const owner = owners.get(roomId)!
        const control = async (input: unknown) => take(await owner.control(input, budget))
        const users = await Promise.all(
          Array.from({ length: clients }, async (_, n) => {
            const key = take(
              await server.assign(
                roomId,
                n === 0
                  ? { seat: 'customer', peer: 'Ada', role: 'player' }
                  : { seat: 'spectator' + n, peer: 'Bo', role: 'spectator' },
              ),
            )
            const client = playClient(server.url, key, transport)
            take(await client.connect())
            return client
          }),
        )
        const [ada, ...spectators] = users
        const states = []
        for (const [i, atUs] of [8333, 16667].entries()) {
          const start = performance.now()
          const amount = i === 0 ? (index % 2 === 0 ? 1 : 3) : ada.read(cash)! >= 12 ? 2 : 1
          const order = ada.command(i + 1, 'buy', amount)
          assert.equal(take(await ada.exchange(order)).kind, 'accepted')
          await control({ kind: 'tick', seq: i + 1, atUs })
          const receipt = take(await ada.lookup(order))
          assert.ok(
            receipt.kind === 'final' &&
              receipt.status === 'applied' &&
              receipt.point.positionUs === atUs,
          )
          await Promise.all(users.map(async (c) => take(await c.poll())))
          states.push(fields.map((f) => ada.read(f)))
          latencies.push(elapsed(start))
          for (const bo of spectators) {
            assert.equal(bo.read(stock), ada.read(stock))
            assert.equal(bo.read(cash), undefined)
          }
        }
        const { outputs } = (await control({ kind: 'inspect' })) as { outputs: number[] }
        assert.deepEqual({ states, outputs }, expected[index])
      }),
    )
  } finally {
    take(await server.shutdown())
    const status = server.inspect()
    assert.deepEqual(
      [status.connections, status.pending, status.grants, status.rooms, status.timers],
      [0, 0, 0, 0, 0],
    )
    if (pool) assert.deepEqual([pool.inspect().rooms, pool.inspect().outstanding], [0, 0])
  }
  assert.ok(bytes.received > 0 && bytes.sent > 0)
  return bytes.sent + bytes.received
}

async function measure(mode: 'direct' | 'server' | 'workers') {
  const pool =
    mode === 'workers'
      ? roomWorkers({
          size: workers,
          limits: { roomsPerWorker: Math.ceil(rooms / workers), maxLagMs: 60000 },
          program: new URL('./worker-game.ts', import.meta.url),
          nowUs: () => 0,
        })
      : undefined
  const times: number[] = []
  const run = async (latencies: number[]) => {
    if (mode !== 'direct') return hosted(pool, latencies)
    assert.deepEqual(
      names.map((_, i) => reference(i, latencies)),
      expected,
    )
    return 0
  }
  try {
    for (let i = 0; i < warmups; i++) await run([])
    const before = pool?.inspect()
    const cpu = process.cpuUsage()
    let rss = process.memoryUsage.rss(),
      bytes = 0
    for (let i = 0; i < rounds; i++) {
      bytes += await run(times)
      rss = Math.max(rss, process.memoryUsage.rss())
    }
    const { user, system } = process.cpuUsage(cpu)
    const sorted = times.toSorted((a, b) => a - b)
    const percentile = (fraction: number) => sorted[Math.ceil(fraction * sorted.length) - 1]
    const p95 = percentile(0.95)
    const misses = times.filter((t) => t > limits.deadlineMs).length
    const rssMiB = rss / 2 ** 20
    const metrics = pool?.inspect()
    const workerBytes =
      metrics && before
        ? metrics.sentBytes + metrics.receivedBytes - before.sentBytes - before.receivedBytes
        : 0
    return {
      mode,
      pass:
        p95 <= limits.p95Ms && rssMiB <= limits.rssMiB && misses / times.length <= limits.maxMissRate,
      inputToViewMs: { p50: percentile(0.5), p95, p99: percentile(0.99), raw: times },
      misses,
      cpuMs: (user + system) / 1000,
      rssMiB,
      httpBodyBytes: bytes,
      workerJsonBytes: workerBytes,
      peakOutstanding: metrics?.peak ?? 0,
      refused: metrics?.refused ?? 0,
    }
  } finally {
    await pool?.close()
  }
}
const results = []
for (const mode of ['direct', 'server', 'workers'] as const) results.push(await measure(mode))
console.log(JSON.stringify({ environment, workload, expected, results }, null, 2))
