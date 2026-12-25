import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  runtime,
  world,
  clock,
  event,
  snapshot,
  random,
  sequence,
  parallel,
} from '../packages/engine/src/public'
import { a, b, room, project } from './multi-world-declaration-fixture'

test('144 independently clocked worlds retain their ticks and seeds across DSL, JSON and YAML', () => {
  const rooms: world.Instance[] = []
  const expected = new Map<string, { steps: number; seed: number }>()
  for (const source of ['virtual', 'realtime', 'manual', 'variable'] as const) {
    for (const hz of [7, 30, 60]) {
      for (const scale of [0, 0.5, 1]) {
        for (const active of [true, false]) {
          for (const seed of [0, 0xffffffff]) {
            const id = 'R' + rooms.length
            const mode =
              source === 'variable' ? clock.define({ mode: 'variable', hz }) : clock.fixed(hz, source)
            rooms.push(
              world.instance(
                id,
                'room',
                mode,
                clock.scale(scale),
                random.seed(seed),
                active ? world.running() : world.paused(),
              ),
            )
            // Drive virtual time for one second and real time for two.
            // No engine clock or normalized policy is used as the oracle.
            const funded = source === 'realtime' ? 2 * scale : scale
            const steps =
              !active || source === 'manual' || !funded
                ? 0
                : source === 'variable'
                  ? 1
                  : Math.floor(hz * funded)
            expected.set(id, { steps, seed })
          }
        }
      }
    }
  }
  assert.equal(expected.size, 144)
  const typed = runtime.define(room, rooms)
  const reversed = { ...typed, instances: rooms.slice().reverse() }
  const plan = runtime.compile(typed)
  const advance = sequence(runtime.advance(1), runtime.advance(2, 'realtime'))
  function run(input: unknown) {
    const compiled = runtime.compile(input)
    assert.deepEqual(compiled, plan)
    const session = runtime.run(compiled)
    try {
      assert.deepEqual(runtime.execute(session, advance), [[], []])
      return rooms.map(({ id }) => {
        const result = runtime.execute(session, snapshot.capture(world.ref(id)))
        assert.deepEqual(
          { steps: result.clock.steps, seed: result.simulation.seed },
          expected.get(id),
          id,
        )
        return result
      })
    } finally {
      runtime.close(session)
    }
  }
  const reference = run(typed)
  assert.deepEqual(run(runtime.parse(runtime.serialize(reversed))), reference)
  assert.deepEqual(run(parse(stringify(reversed))), reference)
})

test('mixed invalid and stale edits leave the entire revision and all actual states untouched', () => {
  const s = runtime.run(project)
  try {
    const before = runtime.describe(s)
    const observed = runtime.observe(s)
    for (const patch of [
      { op: 'replace', path: '/instances/B/clock/hz', value: 0 },
      { op: 'replace', path: '/instances/C/state', value: 'running' },
      { op: 'replace', path: '/instances/B/seed', value: 2 },
      { op: 'test', path: '/instances/B/state', value: 'running' },
      { op: 'replace', path: '/instances/__proto__/state', value: 'paused' },
    ] as const) {
      assert.throws(() =>
        runtime.apply(s, {
          baseRevision: 0,
          patch: [{ op: 'replace', path: '/instances/A/state', value: 'paused' }, patch],
        }),
      )
      assert.equal(runtime.describe(s).ir, before.ir)
      assert.deepEqual(runtime.observe(s), observed)
    }
    assert.deepEqual(
      runtime.apply(s, {
        baseRevision: 0,
        patch: [
          { op: 'test', path: '/instances/B/state', value: 'paused' },
          { op: 'replace', path: '/instances/B/state', value: 'running' },
          { op: 'replace', path: '/instances/B/clock/hz', value: 15 },
        ],
      }),
      { revision: 1, updated: ['B'] },
    )
    assert.equal(runtime.describe(s).ir.definitions, before.ir.definitions)
    assert.equal(runtime.describe(s).ir.instances.A, before.ir.instances.A)
    assert.throws(
      () =>
        runtime.apply(s, {
          baseRevision: 0,
          patch: [{ op: 'replace', path: '/instances/A/state', value: 'paused' }],
        }),
      /revision/,
    )
    runtime.execute(s, runtime.advance(1))
    assert.deepEqual(
      runtime.observe(s).worlds.map((w) => w.steps),
      [60, 15],
    )
  } finally {
    runtime.close(s)
  }
})

test('reconciliation owns only state and clock, never replaying operations or resetting game values', () => {
  const plan = runtime.compile(project)
  const s = runtime.run(plan),
    independent = runtime.run(plan)
  try {
    const ops = sequence(
      world.pause(a),
      event.post(a, 'damage'),
      world.step(a, 10),
      snapshot.capture(a, 'checkpoint'),
    )
    assert.equal(runtime.query(s, world.inspect(a)).status, 'running')
    runtime.execute(s, JSON.parse(JSON.stringify(ops)))
    assert.equal(runtime.query(s, snapshot.read(snapshot.ref('checkpoint'))).clock.steps, 10)
    assert.equal(runtime.describe(s).ir.instances.A.state, 'running')
    assert.deepEqual(runtime.apply(s, world.configure(a, world.running())), {
      revision: 0,
      updated: ['A'],
    })
    assert.deepEqual(runtime.apply(s, world.configure(a, world.running())), { revision: 0, updated: [] })
    assert.equal(runtime.query(s, world.inspect(a)).steps, 10)
    assert.equal(runtime.query(s, world.inspect(a)).values['player.health'], 90)
    assert.equal(runtime.query(independent, world.inspect(a)).values['player.health'], 100)
    assert.throws(() => runtime.query(independent, snapshot.read(snapshot.ref('checkpoint'))))
    runtime.apply(s, world.configure(b, clock.scale(0.5), world.running()))
    assert.equal(runtime.describe(s).ir.instances.B.clock.hz, 30)
    runtime.execute(s, runtime.advance(1))
    assert.equal(runtime.query(s, world.inspect(b)).steps, 15)
  } finally {
    runtime.close(s)
    runtime.close(independent)
  }
})

test('a clock rate change preserves elapsed time, queued input and the new epoch across a restore', () => {
  const s = runtime.run(project)
  try {
    runtime.execute(s, sequence(runtime.advance(1), event.post(a, 'damage')))
    runtime.apply(s, world.configure(a, clock.fixed(30), world.paused()))
    runtime.execute(
      s,
      sequence(
        world.step(a, 10),
        snapshot.capture(a, 'base'),
        snapshot.restore(snapshot.ref('base'), world.instance('copy', 'room')),
      ),
    )
    const copy = world.ref('copy')
    const before = runtime.query(s, world.inspect(a))
    assert.equal(before.steps, 70)
    assert.equal(before.time, 1.333333)
    assert.equal(before.values['player.health'], 90)
    runtime.execute(s, parallel(world.step(a, 20), world.step(copy, 20)))
    assert.equal(runtime.query(s, world.inspect(a)).time, 2)
    assert.deepEqual(runtime.execute(s, snapshot.capture(a)), runtime.execute(s, snapshot.capture(copy)))
    const ir = runtime.describe(s)
    assert.throws(
      () =>
        runtime.apply(s, {
          baseRevision: ir.revision,
          patch: [
            { op: 'replace', path: '/instances/B/state', value: 'running' },
            { op: 'replace', path: '/instances/A/clock/source', value: 'manual' },
          ],
        }),
      /clockSource/,
    )
    assert.equal(runtime.describe(s).ir, ir.ir)
    assert.equal(runtime.query(s, world.inspect(b)).status, 'paused')
  } finally {
    runtime.close(s)
  }
})

test('changing rates and time sources preserves the next frame over 512 checkpoint restores', () => {
  const session = runtime.run(runtime.define(room, world.instance('A', 'room')))
  const save = (ref: world.Ref) => runtime.execute(session, snapshot.capture(ref))
  let seed = 7231
  function draw<T>(choices: readonly T[]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return choices[seed % choices.length]
  }
  try {
    for (let i = 0; i < 512; i++) {
      const hz = draw([1, 3, 7, 11, 24, 30, 45, 59, 60, 100, 125, 144, 240, 500])
      const source = draw(['virtual', 'realtime', 'virtual'] as const)
      const policy = draw([clock.fixed(hz, source), clock.variable(source), clock.fixed(hz, source)])
      const state = draw([world.paused(), world.running(), world.running()])
      const before = save(a)
      runtime.apply(
        session,
        world.configure(a, policy, clock.scale(draw([0, 0.5, 0.75, 1, 1.25, 1.75, 2])), state),
      )
      assert.deepEqual(save(a).simulation, before.simulation)
      if (i % 9 === 0) runtime.execute(session, event.post(a, 'damage'))
      const baseline = save(a)
      runtime.execute(session, snapshot.restore(baseline, world.instance('B', 'room')))
      assert.deepEqual(save(b), baseline)
      const seconds = draw([0, 0.0000005, 0.01, 1 / 120, 1 / 59, 0.02, 0.125])
      if (state.value === 'paused') {
        const count = draw([1, 2, 3, 13, 27])
        runtime.execute(session, parallel(world.step(a, count), world.step(b, count)))
      } else assert.deepEqual(runtime.execute(session, runtime.advance(seconds, source)), [])
      assert.deepEqual(save(b), save(a), 'checkpoint ' + i)
      runtime.execute(session, world.dispose(b))
    }
    assert.equal(runtime.query(session, world.inspect(a)).steps, 2238)
    assert.deepEqual(runtime.observe(session).diagnostics, [])
  } finally {
    runtime.close(session)
  }
})

test('multi-address patches match an independent model through 500 accepted and rejected edits', () => {
  // Names inherited from Object.prototype are ordinary author IDs. Detect
  // accidental prototype lookups and edits to the wrong slot after a sort.
  const ids = ['toString', 'B', 'constructor', 'A', 'valueOf']
  const session = runtime.run(
    runtime.define(
      room,
      ids.map((id) => world.instance(id, 'room', clock.manual())),
    ),
  )
  const expected = new Map(ids.map((id) => [id, { state: 'running', hz: 60, steps: 0 }]))
  let revision = 0
  let accepted = 0
  try {
    for (let i = 0; i < 500; i++) {
      const x = ids[(i * 3 + Math.floor(i / 5)) % ids.length]
      const y = ids[(ids.indexOf(x) + 1 + (i % 4)) % ids.length]
      const first = expected.get(x)!
      const second = expected.get(y)!
      if (i % 7 === 0) {
        const target = world.ref(x)
        runtime.execute(session, sequence(event.post(target, 'damage'), world.step(target)))
        first.steps++
      }
      const before = runtime.describe(session).ir
      const frame = runtime.observe(session)
      const state = i % 2 ? 'paused' : 'running'
      const hz = [7, 24, 30, 60, 100, 144][i % 6]
      const patch: Extract<runtime.Change, { patch: unknown }>['patch'] = [
        { op: 'test', path: '/instances/' + x + '/state', value: first.state },
        { op: 'replace', path: '/instances/' + x + '/state', value: state },
        { op: 'test', path: '/instances/' + x + '/state', value: state },
        { op: 'replace', path: '/instances/' + y + '/clock/hz', value: hz },
      ]
      const scenario = i % 5
      if (scenario === 1)
        patch.push({ op: 'test', path: '/instances/' + y + '/clock/hz', value: hz + 1 })
      if (scenario === 2) patch.push({ op: 'replace', path: '/instances/' + x + '/clock/hz', value: 0 })
      const change = { baseRevision: scenario === 0 ? revision + 1 : revision, patch }
      if (scenario < 3) {
        assert.throws(() => runtime.apply(session, change))
        assert.equal(runtime.describe(session).ir, before)
        assert.deepEqual(runtime.observe(session), frame)
      } else {
        const updated = []
        if (first.state !== state) updated.push(x)
        if (second.hz !== hz) updated.push(y)
        if (updated.length) revision++
        assert.deepEqual(runtime.apply(session, change), { revision, updated })
        accepted++
        first.state = state
        second.hz = hz
      }
      const doc = runtime.describe(session)
      assert.equal(doc.revision, revision)
      assert.equal(doc.ir.definitions, before.definitions)
      for (const row of runtime.observe(session).worlds) {
        const id = row.handle.id
        const model = expected.get(id)!
        if (id !== x && id !== y) assert.equal(doc.ir.instances[id], before.instances[id])
        assert.equal(doc.ir.instances[id].state, model.state)
        assert.equal(doc.ir.instances[id].clock.hz, model.hz)
        assert.equal(row.status, model.state)
        assert.equal(row.clock.hz, model.hz)
        assert.equal(row.steps, model.steps)
        assert.equal(row.values['player.health'], 100 - model.steps * 10)
      }
    }
    assert.equal(accepted, 200)
  } finally {
    runtime.close(session)
  }
})
