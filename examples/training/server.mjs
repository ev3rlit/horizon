import { parseArgs } from 'node:util'
import { listenTraining } from '../../packages/hosting-grpc/server.mjs'
import { trainingSessions } from '../../packages/engine/src/hosting/training.ts'
import { simulationPool } from '../../packages/engine/src/simulation/pool.ts'
import { arenaSpace } from '../../packages/engine/src/simulation/space.ts'

export function point(f) {
  const { blue, red } = f.views
  return {
    observation: [...blue.observation, ...red.observation],
    mask: [...blue.mask, ...red.mask],
    reward: f.rewards.blue,
    ticks: f.ticks,
    atUs: f.atUs,
    reason: f.reason === 'blue' ? 'victory' : f.reason === 'red' ? 'defeat' : f.reason,
  }
}

// Wire tokens belong to H6. Never use a transport generation as a worker lease.
export async function serve({
  port = 0,
  capacity = 64,
  workers = 2,
  limit = 120,
  fixture = false,
  drop = 0,
  trace,
  boundary,
  timing,
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1e9) throw RangeError('limit')
  const pool = simulationPool({ capacity, workers })
  const slots = Array.from({ length: capacity }, (_, i) => i)
  const draining = new Map()
  const requests = new Map()
  const stats = { steps: 0, resets: 0, frames: 0, stepMs: 0, resetMs: 0, transitions: 0, traceErrors: 0 }
  const registry = trainingSessions(
    arenaSpace,
    { capacity, maxRows: capacity, history: 16 },
    (session, name) => {
      const slot = slots.shift()
      if (slot === undefined) throw Error('capacity')
      let frame
      function publish(value) {
        frame = value
        stats.frames++
        if (value.reason !== 'initial') stats.transitions++
        if (trace)
          try {
            trace({ session, request: requests.get(session), slot: name, frame: value })
          } catch {
            stats.traceErrors++
          }
        return point(value)
      }
      return {
        async reset(seed) {
          const arena = fixture && name === 'B' ? { damage: 100 } : {}
          return publish(
            await pool.reset(slot, { seed, episode: 1, limit, arena, ...(timing && { timing }) }),
          )
        },
        async step([blue, red]) {
          return publish(await pool.step(slot, frame.token, { blue, red }))
        },
        close() {
          const tasks = draining.get(session) ?? []
          tasks.push(pool.release(slot).then(() => slots.push(slot)))
          draining.set(session, tasks)
        },
      }
    },
  )
  if (!registry.ok) throw Error(registry.error.code)
  const api = registry.value
  let dropped = false
  const drive = (kind) => async (input) => {
    const start = performance.now()
    const owner = !requests.has(input.session)
    if (owner) requests.set(input.session, input.request)
    try {
      const result = await api[kind + 'Batch'](input)
      stats[kind + 's']++
      stats[kind + 'Ms'] += performance.now() - start
      // The profiler brackets only admitted work, excluding the initial
      // reset and teardown of each session from worker and server counters.
      if (boundary && kind === 'reset' && input.request === 1 && result.ok)
        boundary('ready', input.session)
      if (
        !dropped &&
        kind === 'step' &&
        input.request === drop &&
        result.ok &&
        result.value.status === 'completed'
      ) {
        dropped = true
        throw Error('test response lost after commit')
      }
      return result
    } finally {
      if (owner) requests.delete(input.session)
    }
  }
  const sessions = {
    ...api,
    resetBatch: drive('reset'),
    stepBatch: drive('step'),
    async closeSession(session) {
      boundary?.('closing', session)
      const result = await api.closeSession(session)
      try {
        await Promise.all(draining.get(session) ?? [])
      } finally {
        draining.delete(session)
      }
      return result
    },
  }
  let server
  try {
    server = await listenTraining(sessions, { port, maxBytes: 4 * 1024 * 1024 })
  } catch (e) {
    await pool.close()
    throw e
  }
  return {
    address: server.address,
    inspect: () => ({ ...stats, free: slots.length, ...pool.inspect() }),
    async close() {
      try {
        await server.close()
      } finally {
        await pool.close()
      }
    },
  }
}

if (import.meta.main) {
  const number = { type: 'string' }
  const { values: v } = parseArgs({
    options: {
      port: number,
      workers: number,
      capacity: number,
      limit: number,
      drop: number,
      fixture: { type: 'boolean' },
    },
  })
  const server = await serve(
    Object.fromEntries(Object.entries(v).map(([k, v]) => [k, k === 'fixture' ? v : Number(v)])),
  )
  console.log(server.address)
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await server.close()
      console.log(JSON.stringify(server.inspect()))
    })
}
