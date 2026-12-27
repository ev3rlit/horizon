import assert from 'node:assert/strict'
import { z } from 'zod'
import { frequency } from '../packages/engine/src/composition'
import { compileExecution, type Stamp } from '../packages/engine/src/execution'
import { openExecutionWorld, type SavedExecutionWorld } from '../packages/engine/src/worlds'
import type { Result } from '../packages/engine/src/result'

export function get<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
export function rejects(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('unexpected acceptance: ' + code)
  assert.equal(r.error.code, code)
}
const processing = { executor: 'cpu', writes: [], outputs: {}, effects: [] }
const plan = get(
  compileExecution(
    {
      version: 1,
      sources: { press: { clock: 'sim', contract: 'event' } },
      maps: {},
      root: {
        kind: 'group',
        id: 'root',
        pause: 'inherit',
        inputs: { press: { port: 'press' } },
        outputs: {},
        children: [
          { kind: 'unit', id: 'move', work: 'move', clock: 'sim', when: frequency(120), reads: {} },
          {
            kind: 'unit',
            id: 'read',
            work: 'read',
            clock: 'sim',
            when: frequency(60),
            reads: { commands: { mode: 'windowOf', from: { port: 'press' } } },
          },
        ],
      },
    },
    {
      contracts: { event: 'event' },
      work: {
        move: { ...processing, inputs: {} },
        read: { ...processing, inputs: { commands: 'event' } },
      },
    },
  ),
)
const initial = { steps: 0, hits: [] as number[] }
export function owner(id = 'arena', saved?: SavedExecutionWorld, generation = saved ? 2 : 1) {
  const scope = { id, generation }
  const world = get(
    openExecutionWorld(
      plan,
      {
        scope,
        state: initial,
        schema: z.strictObject({ steps: z.int(), hits: z.array(z.int()) }),
        sources: { press: { scope, source: ['press'] } },
        work: {
          move: (s) => ({ state: { ...s, steps: s.steps + 1 } }),
          read: (s, job) => ({
            state: {
              ...s,
              hits: [...s.hits, ...(job.reads.commands as readonly Stamp[]).map((e) => e.revision)],
            },
          }),
        },
      },
      saved,
    ),
  )
  return { world, clock: 'sim', bounded: true }
}
export function press(revision: number, at = revision, generation = 1, id = 'arena'): Stamp {
  return { scope: { id, generation }, source: ['press'], clock: 'sim', at, revision }
}
