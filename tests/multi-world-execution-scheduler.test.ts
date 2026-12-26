import assert from 'node:assert/strict'
import test from 'node:test'
import { frequency } from '../packages/engine/src/composition'
import { compileExecution } from '../packages/engine/src/execution'
import { createExecutionScheduler, openExecutionWorld } from '../packages/engine/src/worlds'
import type { Result } from '../packages/engine/src/result'

function get<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const plan = get(
  compileExecution(
    {
      version: 1,
      sources: {},
      maps: {},
      root: {
        id: 'root',
        kind: 'group',
        inputs: {},
        outputs: {},
        pause: 'inherit',
        children: [120, 60, 10].map((hz) => ({
          kind: 'unit',
          id: 'step' + hz,
          when: frequency(hz),
          work: 'step',
          clock: 'sim',
          reads: {},
        })),
      },
    },
    {
      work: { step: { inputs: {}, outputs: {}, writes: [], effects: [], executor: 'cpu' } },
      contracts: {},
    },
  ),
)
const entry = (id: string) => ({
  world: get(
    openExecutionWorld(plan, {
      scope: { id, generation: 1 },
      state: { count: 0 },
      work: {
        step: (s) => ({ state: { count: s.count + 1 } }),
      },
    }),
  ),
  clock: 'sim',
})

test('shared cap counts complete instants, deferred owner goes first, and advance(0) drains debt', () => {
  const a = entry('arena'),
    b = entry('battle')
  const s = get(createExecutionScheduler([a, { ...b, execution: { priority: 10 } }]))
  const first = get(s.advance(0.1, 'virtual', { maxSteps: 1 }))
  assert.equal(first.notices.length, 1)
  assert.equal(first.notices[0].turn[0].ticket.scope.id, 'battle')
  assert.equal(get(s.inspect('arena')).deferred, 1)
  const second = get(s.advance(0, 'virtual', { maxSteps: 1 }))
  assert.equal(second.notices[0].turn[0].ticket.scope.id, 'arena')
  assert.equal(get(s.advance(0)).notices.length, 22)
  assert.equal(get(s.advance(0)).notices.length, 0)
  for (const e of [a, b]) {
    assert.equal(e.world.read().tick, 12)
    assert.equal(e.world.read().state.count, 19)
    assert.equal(e.world.read().at, 100000)
  }
})

test('visibility and pause do not add hidden time; background and local caps carry pending requests', () => {
  const a = entry('game'),
    b = entry('field')
  const s = get(
    createExecutionScheduler([
      { ...a, execution: { visibility: 'visible' } },
      { ...b, execution: { maxSteps: 4, backgroundSteps: 1 } },
    ]),
  )
  get(s.setVisible('game', false))
  get(s.setVisible('field', false))
  get(s.advance(0.1))
  assert.equal(get(s.inspect('game')).elapsed, 0)
  assert.equal(get(s.inspect('field')).steps, 1)
  get(b.world.setPaused(true))
  get(s.advance(1))
  get(b.world.setPaused(false))
  get(s.setVisible('field', true))
  assert.equal(get(s.advance(0)).notices.length, 4)
  assert.equal(get(s.inspect('field')).elapsed, 100000)
  get(s.advance(0.1))
  for (let i = 0; i < 5; i++) get(s.advance(0))
  assert.equal(get(s.inspect('field')).steps, 24)
  assert.equal(get(s.inspect('game')).steps, 0)
  assert.equal(
    createExecutionScheduler([{ ...entry('discard'), execution: { catchUp: 'discard' } }]).ok,
    false,
  )
})

test('input-only clocks consume a timestamped tape before later deadlines, even after a zero budget', () => {
  const p = get(
    compileExecution(
      {
        version: 1,
        maps: {},
        sources: { press: { clock: 'sim', contract: 'event' } },
        root: {
          id: 'root',
          kind: 'group',
          inputs: { press: { port: 'press' } },
          outputs: {},
          pause: 'inherit',
          children: [
            {
              id: 'attack',
              kind: 'unit',
              clock: 'sim',
              when: { kind: 'event', from: { port: 'press' } },
              work: 'hit',
              reads: {},
            },
          ],
        },
      },
      {
        contracts: { event: 'event' },
        work: { hit: { executor: 'cpu', inputs: {}, outputs: {}, writes: [], effects: [] } },
      },
    ),
  )
  const scope = { id: 'test', generation: 0 }
  const world = get(
    openExecutionWorld(p, {
      scope,
      state: { hits: 0 },
      work: { hit: (s) => ({ state: { hits: s.hits + 1 } }) },
      sources: { press: { scope, source: ['press'] } },
    }),
  )
  const inputs = [10000, 10000, 12000].map((at, i) => ({
    at,
    revision: i,
    clock: 'sim',
    source: ['press'],
    scope,
  }))
  const s = get(createExecutionScheduler([{ world, clock: 'sim', inputs }]))
  assert.equal(get(s.advance(0.1, 'virtual', { maxSteps: 0 })).notices.length, 0)
  assert.equal(world.read().state.hits, 0)
  assert.equal(get(s.advance(0, 'virtual', { maxSteps: 1 })).notices[0].turn.length, 2)
  assert.equal(world.read().at, 10000)
  assert.equal(get(s.advance(0.1)).notices.length, 1)
  assert.equal(world.read().at, 12000)
  assert.equal(get(s.advance(0)).notices.length, 0)
  assert.equal(world.read().state.hits, 3)
})

test('elapsed time is scaled and charged to the selected source; injected budgets split turns safely', () => {
  let tick = 0
  const game = entry('slow')
  const s = get(
    createExecutionScheduler([{ ...game, time: { source: 'realtime', scale: 0.5 } }], () => tick++),
  )
  get(s.advance(1))
  assert.equal(get(s.inspect('slow')).elapsed, 0)
  const batch = get(s.advance(0.2, 'realtime', { budgetMs: 3 }))
  assert.ok(batch.notices.length > 0 && batch.notices.length < 12)
  assert.equal(batch.failures.length, 0)
  get(s.advance(0, 'realtime'))
  assert.equal(game.world.read().at, 100000)
  assert.equal(game.world.read().tick, 12)
})
