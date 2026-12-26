// Run with node --import tsx tests/world-hosting/h2-execution.ts.
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { frequency } from '../../packages/engine/src/composition/index.js'
import { openExecutionGroup, openExecutionHost } from '../../packages/engine/src/hosting/execution.js'
import type { Result } from '../../packages/engine/src/result.js'

// Execution lives in a separate workstream. Keep the rest of the hosting
// suite buildable on a checkout that does not provide that optional runtime.
const execution = '../../packages/engine/src/execution/index.ts'
const worlds = '../../packages/engine/src/worlds/index.ts'
export const available = existsSync(new URL(execution, import.meta.url))
export const get = <T>(r: Result<T>) => {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value
}
export async function exercise() {
  const { compileExecution } = await import(execution)
  const { openExecutionWorld, createExecutionScheduler } = await import(worlds)
  const runtime = { openExecutionWorld, createExecutionScheduler }
  const rates = [120, 60, 10]
  const each = <T>(fn: (key: string) => T) =>
    Object.fromEntries(rates.map((hz) => ['step' + hz, fn('step' + hz)]))
  const plan = compileExecution(
    {
      version: 1,
      sources: {},
      maps: {},
      root: {
        kind: 'group',
        id: 'arena',
        pause: 'inherit',
        inputs: {},
        outputs: {},
        children: rates.map((hz) => ({
          kind: 'unit',
          id: 'step' + hz,
          when: frequency(hz),
          work: 'step' + hz,
          clock: 'sim',
          reads: {},
        })),
      },
    },
    {
      contracts: { event: 'event' },
      work: each((key) => ({
        inputs: {},
        outputs: key === 'step120' ? { score: 'event' } : {},
        writes: [key],
        effects: [],
        executor: 'cpu',
      })),
    },
  )
  if (!plan.ok) throw new Error(JSON.stringify(plan.error))
  const room = (id: string, fail = false, onStep?: (key: string, at: number) => void) => ({
    plan: plan.value,
    clock: 'sim',
    program: {
      scope: { id, generation: 1 },
      state: each(() => 0),
      schema: z.strictObject(each(() => z.int())),
      work: each((key) => (state: Record<string, number>, job: { ticket: { at: number } }) => {
        onStep?.(key, job.ticket.at)
        if (fail && key === 'step60' && job.ticket.at === 16667) throw Error('internal failure')
        return {
          state: { ...state, [key]: state[key] + 1 },
          outputs: key === 'step120' ? ['score'] : [],
        }
      }),
    },
  })
  return { runtime, room, compileExecution }
}

if (import.meta.main) {
  if (!available) throw new Error('This example needs the optional Execution runtime.')
  const { runtime, room } = await exercise()
  const controller = get(openExecutionHost(runtime, { ...room('arena'), history: 2 }))
  try {
    const q = { id: 1, through: 100000 }
    const head = get(controller.submit(q, 1))
    const tail = get(controller.resume(q.id, 11))
    const replay = get(controller.lookup(q))
    console.log({
      first: head.tick,
      rest: tail.tick - head.tick,
      at: tail.at,
      state: get(controller.inspect()).state,
      retained: replay.status === 'completed' ? replay.commits.length : 0,
      additional: get(controller.inspect()).tick - tail.tick,
    })
  } finally {
    get(controller.close())
  }

  const group = get(
    openExecutionGroup(runtime, { source: 'virtual', rooms: [room('A', true), room('B')] }),
  )
  try {
    for (const seq of [1, 2]) {
      const batch = get(group.sample({ seq, through: seq * 100000 }))
      console.log(
        batch.map(({ id, tick, at, failedAt, commits }) => ({
          id,
          tick,
          at,
          failedAt,
          newCommits: commits.length,
        })),
      )
    }
  } finally {
    get(group.close())
  }
}
