import test from 'node:test'
import assert from 'node:assert/strict'
import { openExecutionHost, openExecutionGroup } from '../packages/engine/src/hosting/execution.js'
import type { Result } from '../packages/engine/src/result.js'
import { available, exercise, get } from './world-hosting/h2-execution.js'

function denied(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code)
}
const optional = { skip: available ? false : 'optional Execution runtime absent' }
const q = { id: 1, through: 100000 }
const expected = Array.from({ length: 12 }, (_, i) => ({
  tick: i + 1,
  at: Math.round(((i + 1) * 1000000) / 120),
  outputs: [{ port: 'score', revision: i + 1 }],
}))

test('H2-D · automatic preflight rejects an external owner before opening any room', () => {
  const never = {
    openExecutionWorld: () => assert.fail(),
    createExecutionScheduler: () => assert.fail(),
  }
  const raw = { world: { read: () => ({ tick: 0, stopped: false }) }, clock: 'sim' }
  // @ts-expect-error callers cannot supply previously opened owners
  denied(openExecutionGroup(never, { source: 'virtual', rooms: [raw] }), 'hosting.unsupported')
})

test(
  'H2-D · one request and 1+11 turns preserve all twelve outputs without double-scoring',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    for (const first of [12, 1, 0]) {
      let runs = 0
      const controller = get(
        openExecutionHost(runtime, { ...room('arena', false, () => runs++), history: 2 }),
      )
      try {
        const head = get(controller.submit(q, first))
        assert.equal(head.tick, first)
        const seen = runs
        assert.deepEqual(get(controller.lookup(q)), head)
        assert.deepEqual(get(controller.submit({ ...q }, 12)), head)
        assert.equal(runs, seen)
        denied(controller.submit({ ...q, through: 100001 }), 'hosting.conflict')
        if (first < 12) {
          assert.equal(head.status, 'pending')
          assert.equal('commits' in head, false)
          denied(controller.submit({ id: 2, through: 200000 }), 'hosting.pending')
          get(controller.setPaused(true))
          denied(controller.resume(1), 'hosting.paused')
          get(controller.setPaused(false))
        }
        const complete = get(controller.resume(1, 12 - first))
        assert.equal(complete.status, 'completed')
        assert.deepEqual(complete.commits, expected)
        assert.deepEqual(get(controller.inspect()).state, { step120: 12, step60: 6, step10: 1 })
        assert.deepEqual(get(controller.lookup(q)), complete)
        assert.deepEqual(get(controller.submit({ ...q, inputs: [], cuts: {} })), complete)
        assert.equal(runs, 19)
        assert.equal(Reflect.set(complete.commits[0].outputs[0], 'revision', 7), false)
        assert.equal(complete.commits[0].outputs[0].revision, 1)
      } finally {
        get(controller.close())
      }
      get(controller.close())
      denied(controller.submit(q), 'hosting.closed')
    }
  },
)

test(
  'H2-D · request admission does not consume an ID on errors; pending entries survive history eviction',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    const controller = get(openExecutionHost(runtime, { ...room('admit'), history: 2 }))
    try {
      denied(controller.submit({ id: 2, through: 1000 }), 'hosting.order')
      denied(
        controller.submit({
          ...q,
          cuts: { x: { scope: { id: 'x', generation: 1 }, through: 0, revision: 0 } },
        }),
        'execution.clock',
      )
      const a = { id: 1, through: 1000 }
      const b = { id: 2, through: 2000 }
      const c = { id: 3, through: 100000 }
      assert.deepEqual(get(controller.submit(a, 0)), {
        id: 1,
        at: 0,
        tick: 0,
        status: 'completed',
        commits: [],
      })
      get(controller.submit(b))
      get(controller.submit(c, 0))
      assert.equal(get(controller.lookup(a)).status, 'completed')
      get(controller.resume(3))
      denied(controller.lookup(a), 'hosting.expired')
      denied(controller.submit(a), 'hosting.expired')
      assert.equal(get(controller.lookup(b)).status, 'completed')
      assert.equal(get(controller.lookup(c)).tick, 12)
    } finally {
      get(controller.close())
    }
  },
)

test(
  'H2-E · failure discards a whole turn and retains both the earlier score and the failing path',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    const controller = get(openExecutionHost(runtime, { ...room('failed', true), history: 1 }))
    try {
      get(controller.submit(q, 1))
      const failed = get(controller.resume(1))
      assert.deepEqual(failed, {
        id: 1,
        status: 'failed',
        tick: 1,
        at: 8333,
        commits: expected.slice(0, 1),
        failedAt: 16667,
      })
      assert.deepEqual(get(controller.inspect()).failure, {
        code: 'world.prepare',
        path: ['arena', 'step60'],
        at: 16667,
      })
      assert.deepEqual(get(controller.inspect()).state, { step120: 1, step60: 0, step10: 0 })
      denied(controller.submit({ id: 2, through: 200000 }), 'hosting.halted')
      assert.deepEqual(get(controller.lookup(q)), failed)
      assert.deepEqual(get(controller.resume(1)), failed)
    } finally {
      get(controller.close())
    }
  },
)

test(
  'H2-E · a quarantined room cannot spend more budget while its sibling reaches 24 turns',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    const group = get(
      openExecutionGroup(runtime, { source: 'virtual', rooms: [room('A', true), room('B')] }),
    )
    try {
      const first = get(group.sample({ seq: 1, through: 100000 }))
      assert.deepEqual(first[0], {
        id: 'A',
        tick: 1,
        at: 8333,
        elapsed: 100000,
        commits: expected.slice(0, 1),
        failedAt: 16667,
      })
      assert.deepEqual(first[1].commits, expected)
      assert.deepEqual(get(group.sample({ seq: 1, through: 100000 }, 0)), first)
      denied(group.sample({ seq: 1, through: 110000 }), 'hosting.conflict')
      const second = get(group.sample({ seq: 2, through: 200000 }))
      assert.deepEqual(second[0], { ...first[0], commits: [] })
      assert.deepEqual(
        second[1].commits.map((x) => x.tick),
        expected.map((x) => x.tick + 12),
      )
      assert.deepEqual(get(group.inspect('A')).failure, {
        code: 'world.prepare',
        path: ['arena', 'step60'],
        at: 16667,
      })
      assert.equal(get(group.inspect('B')).at, 200000)
      assert.equal(get(group.inspect('B')).tick, 24)
    } finally {
      get(group.close())
    }
  },
)

test(
  'H2-D · shared funding, budget changes, duplicate samples and paused debt have separate cursors',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    const group = get(openExecutionGroup(runtime, { source: 'realtime', rooms: [room('A'), room('B')] }))
    try {
      denied(group.sample({ seq: 1, through: 100000, pause: ['missing'] }), 'hosting.invalid')
      const sample = { seq: 1, through: 100000, pause: ['A'] }
      const head = get(group.sample(sample, 2))
      assert.deepEqual(
        head.map((r) => r.tick),
        [1, 1],
      )
      assert.deepEqual(get(group.sample(sample)), head)
      assert.deepEqual(
        get(group.sample({ seq: 2, through: 200000, resume: ['A'] })).map((r) => r.tick),
        [1, 24],
      )
      assert.deepEqual(
        get(group.drain()).map((r) => r.tick),
        [12, 24],
      )
      assert.deepEqual(
        get(group.drain()).map((r) => r.commits.length),
        [0, 0],
      )
      denied(group.sample(sample), 'hosting.expired')
    } finally {
      get(group.close())
    }
  },
)

test(
  'H2-D · reject duplicate, incompatible, borrowed and restored owners before any scheduled work',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    let count = 0
    const a = room('A', false, () => count++)
    const b = room('B')
    const group = (last: typeof b) =>
      openExecutionGroup(runtime, { source: 'virtual', rooms: [a, last] })
    denied(group(a), 'hosting.owner')
    for (const entry of [
      { ...b, clock: 'another' },
      { ...b, channel: 'interactive' },
      { ...b, execution: { catchUp: 'discard' } },
      { ...b, time: { scale: 2 } },
      {
        ...b,
        inputs: [{ clock: 'sim', at: 0, revision: 0, scope: b.program.scope, source: ['missing'] }],
      },
    ])
      denied(group(entry), 'hosting.unsupported')
    for (const through of [1000, 100000]) {
      const initial = runtime.openExecutionWorld(b.plan, b.program).value
      get(initial.advance({ clock: 'sim', seq: 1, through, maxTurns: 0 }))
      const saved = initial.snapshot().value
      initial.dispose()
      const restored = runtime.openExecutionWorld(
        b.plan,
        { ...b.program, scope: { id: 'B', generation: 2 } },
        saved,
      ).value
      try {
        assert.equal(restored.read().tick, 0)
        const fromSave = { ...b, saved },
          borrowed = { ...b, world: restored }
        denied(group(fromSave), 'hosting.unsupported')
        denied(group(borrowed), 'hosting.unsupported')
      } finally {
        restored.dispose()
      }
    }
    const direct = get(openExecutionHost(runtime, { ...a, history: 1 }))
    denied(group(b), 'hosting.owner')
    get(direct.close())
    const auto = get(group(b))
    denied(openExecutionHost(runtime, { ...b, history: 1 }), 'hosting.owner')
    get(auto.close())
    assert.equal(count, 0)
  },
)

test(
  'H2-D · event tape begins at zero, stays detached, and cannot be changed during a budget wait',
  optional,
  async () => {
    const { runtime, compileExecution } = await exercise()
    const scope = { id: 'input', generation: 1 }
    const source = { scope, source: ['press'] }
    const { value: plan } = compileExecution(
      {
        version: 1,
        maps: {},
        sources: { press: { clock: 'sim', contract: 'hit' } },
        root: {
          kind: 'group',
          id: 'root',
          pause: 'inherit',
          inputs: { press: { port: 'press' } },
          outputs: {},
          children: [
            {
              id: 'shot',
              kind: 'unit',
              clock: 'sim',
              work: 'hit',
              when: { kind: 'event', from: { port: 'press' } },
              reads: {},
            },
          ],
        },
      },
      {
        contracts: { hit: 'event' },
        work: {
          hit: {
            executor: 'cpu',
            inputs: {},
            outputs: { score: 'hit' },
            writes: ['score'],
            effects: [],
          },
        },
      },
    )
    const spec = {
      clock: 'sim',
      plan,
      program: {
        scope,
        state: 0,
        sources: { press: source },
        work: { hit: (n: number) => ({ state: n + 1, outputs: ['score'] }) },
      },
    }
    const inputs = [0, 8333, 8334, 16667].map((at, i) => ({
      ...source,
      clock: 'sim',
      at,
      revision: i + 1,
    }))
    const query = { id: 1, through: 16667, inputs }
    const controller = get(openExecutionHost(runtime, { ...spec, history: 1 }))
    try {
      const original = structuredClone(query)
      assert.equal(get(controller.submit(query, 1)).tick, 1)
      query.inputs[0].revision = 99
      denied(controller.submit(query), 'hosting.conflict')
      const final = get(controller.resume(1))
      assert.equal(final.status, 'completed')
      assert.deepEqual(
        final.commits.map((x) => x.at),
        [0, 8333, 8334, 16667],
      )
      assert.deepEqual(get(controller.lookup(original)), final)
      assert.equal(get(controller.inspect()).state, 4)
      denied(
        controller.submit({ id: 2, through: 16668, inputs: [{ ...inputs[3], revision: 5 }] }),
        'execution.lateInput',
      )
      assert.equal(get(controller.submit({ id: 2, through: 16668 })).tick, 4)
    } finally {
      get(controller.close())
    }
    denied(
      openExecutionGroup(runtime, { source: 'virtual', rooms: [{ ...spec, inputs }] }),
      'hosting.unsupported',
    )
    query.inputs[0].revision = 1
    const group = get(openExecutionGroup(runtime, { source: 'virtual', rooms: [{ ...spec, inputs }] }))
    try {
      inputs.pop()
      assert.equal(get(group.sample({ seq: 1, through: 16667 }, 1))[0].tick, 1)
      const tail = get(group.drain())[0]
      assert.deepEqual(
        tail.commits.map((x) => x.at),
        [8333, 8334, 16667],
      )
      assert.equal(get(group.inspect('input')).state, 4)
    } finally {
      get(group.close())
    }
  },
)

test(
  'H2-D · after a committed early stop, returning the original result does not advance or reopen the owner',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    const spec = room('stop')
    const host = get(
      openExecutionHost(runtime, {
        ...spec,
        history: 2,
        program: {
          ...spec.program,
          work: {
            ...spec.program.work,
            step120: (s: Record<string, number>) => ({
              state: { ...s, step120: s.step120 + 1 },
              outputs: ['score'],
              stop: true,
            }),
          },
        },
      }),
    )
    try {
      const done = get(host.submit(q))
      assert.deepEqual(done, {
        status: 'stopped',
        id: 1,
        at: 8333,
        tick: 1,
        commits: expected.slice(0, 1),
      })
      assert.deepEqual(get(host.submit(q)), done)
      denied(host.submit({ id: 2, through: 200000 }), 'hosting.halted')
    } finally {
      get(host.close())
    }
  },
)
