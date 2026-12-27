import test from 'node:test'
import assert from 'node:assert/strict'
import { frequency } from '../packages/engine/src/composition'
import { ok, issue, type Result } from '../packages/engine/src/result'
import {
  compileExecution,
  type Bindings,
  type Dispatch,
  type ExecutionDocument,
  type ExecutionRequest,
  type Registry,
  type Stamp,
  type Unit,
  type Work,
  type Group,
  type Turn,
} from '../packages/engine/src/execution'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function error(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('expected ' + code)
  assert.equal(result.error.code, code)
}
const scope = { id: 'run', generation: 1 }
function assertFrozen(data: unknown) {
  if (typeof data !== 'object' || !data) return
  assert.ok(Object.isFrozen(data))
  for (const part of Object.values(data)) assertFrozen(part)
}

const source = { id: 'input', generation: 1 }
const stamp = (at: number, revision: number, port = 'press'): Stamp => ({
  at,
  revision,
  source: [port],
  scope: source,
  clock: 'sim',
})
const request = (through: number, seq = 1, inputs: Stamp[] = []): ExecutionRequest => ({
  scope,
  clock: 'sim',
  through,
  seq,
  inputs,
  cuts: {},
})
const work = (
  inputs: Work['inputs'] = {},
  outputs: Work['outputs'] = {},
  writes: string[] = [],
): Work => ({ inputs, outputs, writes, effects: [], executor: 'cpu' })
function unit(id: string, count = 8, reads: Unit['reads'] = {}): Unit {
  return { kind: 'unit', id, clock: 'sim', work: id, when: frequency(count), reads }
}
function group(children: Group['children'], id = 'root'): Group {
  return { kind: 'group', pause: 'inherit', id, inputs: {}, outputs: {}, children }
}
function plan(
  children: Group['children'],
  ops: Registry['work'],
  sources: ExecutionDocument['sources'] = {},
  maps: ExecutionDocument['maps'] = {},
) {
  const inputs = Object.fromEntries(Object.keys(sources).map((port) => [port, { port }]))
  return compileExecution(
    { version: 1, root: { ...group(children), inputs }, sources, maps },
    { work: ops, contracts: { state: 'value', hit: 'event' } },
  )
}
function bindings(extra: Partial<Bindings> = {}): Bindings {
  return {
    scope,
    sources: {},
    initial: {},
    authorize: (_, w) => ok(Object.fromEntries(w.writes.map((k) => [k, k]))),
    prepare: () => ({ status: 'ready', outputs: [] }),
    commit: () => ({ status: 'committed', warnings: [] }),
    discard: () => {},
    ...extra,
  }
}

test('clock deadlines agree across split requests, pause, and a portable funded boundary', () => {
  const p = value(
    plan([unit('sample', 120), unit('summary', 60), unit('monitor', 10)], {
      sample: work(),
      summary: work(),
      monitor: work(),
    }),
  )
  const a = value(p.open(bindings()))
  const times = [8332, 8333, 16666, 16667]
  const calls = times.map((at, i) =>
    value(a.advance(request(at, i))).notices.flatMap((n) => n.turn.map((d) => d.work)),
  )
  assert.deepEqual(calls, [[], ['sample'], [], ['sample', 'summary']])
  assert.equal(value(a.advance(request(16667, 3))).notices.length, 0)
  error(a.advance(request(17000, 3)), 'execution.request')
  const limited = request(100000, 4)
  assert.equal(value(a.advance({ ...limited, maxTurns: 0 })).notices.length, 0)
  assert.equal(value(a.advance({ ...limited, maxTurns: 1 })).notices.length, 1)
  const saved = JSON.parse(JSON.stringify(value(a.snapshot())))
  const renewed = { ...scope, generation: 2 }
  const b = value(p.open(bindings({ scope: renewed }), saved))
  const next = value(a.advance(limited))
  assert.deepEqual(
    next.notices.at(-1)?.turn.map((d) => d.work),
    ['sample', 'summary', 'monitor'],
  )
  assert.equal(next.notices.length, 9)
  assert.deepEqual(
    value(b.advance({ ...limited, scope: renewed })),
    JSON.parse(JSON.stringify(next).replaceAll('"generation":1', '"generation":2')),
  )
  error(p.open(bindings(), saved), 'execution.generation')
  error(p.open(bindings({ scope: renewed }), { ...saved, version: 2 }), 'execution.snapshot')
  const paused = value(p.open(bindings()))
  value(paused.advance(request(10000)))
  value(paused.setPaused(['root'], true))
  assert.equal(value(paused.advance(request(1010000, 2))).waiting[0].reason, 'paused')
  value(paused.setPaused(['root'], false))
  assert.equal(value(paused.advance(request(16666, 2))).notices.length, 0)
  assert.equal(value(paused.advance(request(16667, 3))).notices[0].turn[0].ticket.at, 16667)
})
test('refilling a budget rechecks caller data, preserves the accepted batch and rejects bad budgets', () => {
  const p = value(
    plan(
      [unit('step', 8, { entries: { mode: 'windowOf', from: { port: 'press' } } })],
      { step: work({ entries: 'hit' }) },
      { press: { clock: 'sim', contract: 'hit' } },
    ),
  )
  const s = value(p.open(bindings({ sources: { press: { scope: source, source: ['press'] } } })))
  const press = { ...stamp(200000, 1) }
  const q = { ...request(375000, 1, [press]), maxTurns: 1 }
  assert.equal(value(s.advance(q)).notices.length, 1)
  const first = value(s.snapshot())
  press.at = 300000
  error(s.advance(q), 'execution.request')
  press.at = 200000
  for (const maxTurns of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1, null]) {
    assert.equal(s.advance({ ...q, maxTurns } as ExecutionRequest).ok, false)
  }
  const extra = { ...q, unexpected: true }
  assert.equal(s.advance(extra).ok, false)
  let read = false
  const accessor = {
    ...q,
    get seq() {
      read = true
      return 1
    },
  }
  assert.equal(s.advance(accessor).ok, false)
  assert.equal(read, false)
  assert.deepEqual(value(s.snapshot()), first)
  const next = value(s.advance({ ...structuredClone(q), maxTurns: 2 }))
  assert.deepEqual(
    next.notices.map((n) => n.turn[0].reads.entries),
    [[stamp(200000, 1)], []],
  )
  assert.equal(value(s.advance(q)).notices.length, 0)
  s.dispose()
})

test('two consumer windows see every event, even when an attempt fails', () => {
  const p = value(
    plan(
      ['left', 'right'].map((id) =>
        unit(id, 8, { entries: { mode: 'windowOf', from: { port: 'press' } } }),
      ),
      { left: work({ entries: 'hit' }), right: work({ entries: 'hit' }) },
      { press: { clock: 'sim', contract: 'hit' } },
    ),
  )
  let tries = 0
  const s = value(
    p.open(
      bindings({
        sources: { press: { scope: source, source: ['press'] } },
        commit: () =>
          ++tries === 1
            ? { status: 'failed', retry: true, error: issue('sample.busy') }
            : { status: 'committed', warnings: [] },
      }),
    ),
  )
  const q = request(250000, 1, [stamp(10000, 1), stamp(125000, 2), stamp(125001, 3), stamp(250000, 4)])
  const failed = value(s.advance(q)).notices[0]
  assertFrozen(failed)
  assert.equal(failed.receipt.status, 'failed')
  const [first, second] = value(s.advance(q)).notices
  assert.deepEqual(
    first.turn.map((j) => j.reads.entries),
    [q.inputs.slice(0, 2), q.inputs.slice(0, 2)],
  )
  assert.deepEqual(
    second.turn.map((j) => j.reads.entries),
    [q.inputs.slice(2), q.inputs.slice(2)],
  )
  assert.equal(first.turn[0].ticket.run, failed.turn[0].ticket.run)
  assert.equal(first.turn[0].ticket.attempt, 2)
  error(s.advance(request(260000, 2, [stamp(120000, 5)])), 'execution.lateInput')
})
test('a budget checkpoint keeps the slowest window, a strict predecessor and future inputs', () => {
  const events = { mode: 'windowOf', from: { child: 'sensor', port: 'touch' } } as const
  const p = value(
    plan(
      [
        unit('sensor', 8),
        unit('fast', 4, { events }),
        unit('slow', 2, {
          events,
          previous: { mode: 'before', from: { child: 'sensor', port: 'pose' }, initial: 'spawn' },
          presses: { mode: 'windowOf', from: { port: 'press' } },
        }),
      ],
      {
        sensor: work({}, { pose: 'state', touch: 'hit' }),
        fast: work({ events: 'hit' }),
        slow: work({ events: 'hit', previous: 'state', presses: 'hit' }),
      },
      { press: { clock: 'sim', contract: 'hit' } },
    ),
  )
  const b = bindings({
    sources: { press: { scope: source, source: ['press'] } },
    initial: { spawn: stamp(0, 0) },
    prepare({ ticket: t, work }) {
      const ports = work === 'sensor' ? ['pose', 'touch'] : []
      return {
        status: 'ready',
        outputs: ports.map((port) => ({
          scope: t.scope,
          source: [...t.path, port],
          clock: t.clock,
          at: t.at,
          revision: t.run,
        })),
      }
    },
  })
  const q = request(1000000, 1, [stamp(920000, 1), stamp(950000, 2)])
  const all = value(value(p.open(b)).advance(q))
  assertFrozen(all)
  // Independent 8/4/2 Hz calendar. A fast read must leave the slow window open.
  assert.deepEqual(
    all.notices.map(({ turn }) => [
      turn[0].ticket.at,
      ...turn.slice(1).map((job) => [job.work, ...(job.reads.events as Stamp[]).map((x) => x.revision)]),
    ]),
    [
      [125000],
      [250000, ['fast', 1, 2]],
      [375000],
      [500000, ['fast', 3, 4], ['slow', 1, 2, 3, 4]],
      [625000],
      [750000, ['fast', 5, 6]],
      [875000],
      [1000000, ['fast', 7, 8], ['slow', 5, 6, 7, 8]],
    ],
  )
  const s = value(p.open(b))
  for (let i = 0; i < 7; i++)
    assert.deepEqual(value(s.advance({ ...q, maxTurns: 1 })).notices, [all.notices[i]])
  const saved = JSON.parse(JSON.stringify(value(s.snapshot())))
  const history: Stamp[][] = saved.state.clocks[0].history
  const held = Object.fromEntries(history.map((xs) => [xs[0].source.at(-1)!, xs.map((x) => x.revision)]))
  assert.deepEqual(held, { press: [1, 2], pose: [6, 7], touch: [5, 6, 7] })
  assert.deepEqual(value(s.advance(q)).notices, all.notices.slice(7))
  const restored = value(p.open({ ...b, scope: { ...scope, generation: 2 } }, saved))
  const last = value(restored.advance({ ...q, scope: { ...scope, generation: 2 } }))
  const reads = last.notices[0].turn.find((job) => job.work === 'slow')!.reads
  assert.deepEqual(
    (reads.events as Stamp[]).map((x) => x.revision),
    [5, 6, 7, 8],
  )
  assert.equal((reads.previous as Stamp).revision, 7)
  assert.deepEqual(reads.presses, q.inputs)
})
test('same-time jobs follow dependencies, see uncommitted contacts, and stop together', () => {
  const children = [
    unit('ai', 10, { state: { mode: 'same', from: { child: 'combat', port: 'state' } } }),
    unit('combat', 60, {
      pose: { mode: 'same', from: { child: 'physics', port: 'pose' } },
      contacts: { mode: 'windowOf', from: { child: 'physics', port: 'contact' } },
    }),
    unit('physics', 120, {
      velocity: { mode: 'before', from: { child: 'combat', port: 'state' }, initial: 'spawn' },
    }),
  ]
  const ops = {
    ai: work({ state: 'state' }),
    combat: work({ pose: 'state', contacts: 'hit' }, { state: 'state' }),
    physics: work({ velocity: 'state' }, { pose: 'state', contact: 'hit' }),
  }
  const p = value(plan(children, ops))
  const s = value(
    p.open(
      bindings({
        initial: { spawn: stamp(0, 0) },
        prepare(job) {
          const t = job.ticket
          const outputs = Object.keys(ops[job.work as keyof typeof ops].outputs).map((port) => ({
            scope,
            at: t.at,
            source: [...t.path, port],
            revision: t.run,
            clock: t.clock,
          }))
          return job.work === 'combat' && t.run === 2
            ? { status: 'ready', outputs, stop: true }
            : { status: 'ready', outputs }
        },
      }),
    ),
  )
  const report = value(s.advance(request(100000)))
  assert.equal(report.stopped, true)
  assert.deepEqual(
    report.notices.map((n) => n.turn.map((j) => j.work)),
    [['physics'], ['physics', 'combat'], ['physics'], ['physics', 'combat']],
  )
  assert.deepEqual(report.notices[1].turn[0].reads.velocity, { initial: 'spawn' })
  assert.equal((report.notices[1].turn[1].reads.contacts as Stamp[]).length, 2)
  assert.equal((report.notices[2].turn[0].reads.velocity as Stamp).at, 16667)
})
test('nested instances expose only public ports and reject aliasing before execution', () => {
  const instance = (id: string): Group => ({
    ...group([unit('sensor')], id),
    outputs: { value: { child: 'sensor', port: 'raw' } },
  })
  const sink = (port: string): Unit =>
    unit('sink', 8, { value: { mode: 'same', from: { child: 'left', port } } })
  const ops = { sensor: work({}, { raw: 'state' }, ['value']), sink: work({ value: 'state' }) }
  const p = value(plan([instance('left'), instance('right'), sink('value')], ops))
  error(p.open(bindings()), 'execution.writeConflict')
  const s = value(
    p.open(
      bindings({
        authorize: (path) => ok({ value: path.join('.') }),
        prepare: ({ ticket: t, work }) => ({
          status: 'ready',
          outputs:
            work === 'sensor'
              ? [{ scope, at: t.at, source: [...t.path, 'raw'], revision: t.run, clock: t.clock }]
              : [],
        }),
      }),
    ),
  )
  const [notice] = value(s.advance(request(125000))).notices
  assert.deepEqual((notice.turn[2].reads.value as Stamp).source, ['root', 'left', 'sensor', 'raw'])
  error(plan([instance('left'), sink('raw')], ops), 'execution.reference')
  error(plan([instance('left'), instance('left')], ops), 'execution.duplicate')
  error(
    plan([unit('a'), unit('b')], { a: work({}, {}, ['x']), b: work({}, {}, ['x']) }),
    'execution.writeConflict',
  )
  const self = unit('self', 8, { read: { mode: 'hold', from: { child: 'self', port: 'value' } } })
  error(plan([self], { self: work({ read: 'state' }, { value: 'state' }) }), 'execution.cycle')
  error(plan([instance('left'), { ...sink('value'), when: frequency(120) }], ops), 'execution.cadence')
})
test('pinned frame query, asynchronous completion and duplicate delivery', () => {
  const frame: Unit = {
    ...unit('present', 8, { input: { mode: 'hold', map: 'simToDisplay', from: { port: 'weather' } } }),
    clock: 'display',
    when: { kind: 'request', channel: 'frame' },
  }
  const sourceDecl = { weather: { clock: 'sim', contract: 'state' } }
  error(plan([frame], { present: work({ input: 'state' }) }, sourceDecl), 'execution.clock')
  const p = value(
    plan([frame], { present: work({ input: 'state' }) }, sourceDecl, {
      simToDisplay: { from: 'sim', to: 'display' },
    }),
  )
  const jobs: Dispatch[] = [],
    discarded: Turn[] = []
  const s = value(
    p.open(
      bindings({
        sources: { weather: { scope: source, source: ['weather'] } },
        prepare: (job) => {
          jobs.push(job)
          return { status: 'pending' }
        },
        discard: (t) => discarded.push(t),
      }),
    ),
  )
  const q = {
    ...request(90, 1, [stamp(10, 41, 'weather')]),
    clock: 'display',
    channel: 'frame',
    cuts: { weather: { scope: source, through: 11, revision: 41 } },
  }
  const [ticket] = value(s.advance(q)).pending
  assert.deepEqual(jobs[0].reads.input, q.inputs[0])
  assert.deepEqual(value(s.advance(q)).pending, [ticket])
  assert.equal(jobs.length, 1)
  const result = { status: 'ready', outputs: [] } as const
  error(s.complete({ ticket: { ...ticket, attempt: 2 }, result }), 'execution.staleCompletion')
  assert.equal(value(s.complete({ ticket, result })).notices.length, 1)
  error(s.complete({ ticket, result }), 'execution.staleCompletion')
  assert.equal(value(s.advance({ ...q, seq: 2 })).pending.length, 1)
  s.dispose()
  s.dispose()
  assert.equal(discarded.length, 1)
})

test('events remain distinct, changes coalesce, clock and request identity survive JSON round trips', () => {
  const event: Unit = { ...unit('event'), when: { kind: 'event', from: { port: 'press' } } }
  const change: Unit = { ...unit('change'), when: { kind: 'change', from: { port: 'level' } } }
  const p = value(
    plan(
      [event, change],
      { event: work(), change: work() },
      { press: { clock: 'sim', contract: 'hit' }, level: { clock: 'sim', contract: 'state' } },
    ),
  )
  const b = bindings({
    sources: {
      press: { scope: source, source: ['press'] },
      level: { scope: source, source: ['level'] },
    },
  })
  const s = value(p.open(b))
  const q = request(20000, 1, [
    stamp(8000, 1),
    stamp(8000, 2),
    stamp(8000, 1, 'level'),
    stamp(8000, 1, 'level'),
    stamp(15000, 2, 'level'),
  ])
  const first = value(s.advance({ ...q, maxTurns: 1 }))
  assertFrozen(first)
  assert.deepEqual(
    first.notices[0].turn.map((j) => [j.work, j.cause?.revision]),
    [
      ['event', 1],
      ['event', 2],
      ['change', 1],
    ],
  )
  const checkpoint = JSON.parse(JSON.stringify(value(s.snapshot())))
  const restored = value(p.open({ ...b, scope: { ...scope, generation: 2 } }, checkpoint))
  const r = value(restored.advance({ ...q, scope: { ...scope, generation: 2 } }))
  assertFrozen(r)
  assert.deepEqual(
    r.notices.map((n) => n.turn.map((j) => [j.work, j.cause?.revision])),
    [[['change', 2]]],
  )
  assert.equal(value(s.advance(q)).notices.length, 1)
  assert.equal(value(s.advance(request(25000, 2, [stamp(15000, 2, 'level')]))).notices.length, 0)
})
test('group pause, external frame pulses and the manual clock have separate lifetimes', () => {
  const frame: Unit = { ...unit('frame'), clock: 'display', when: { kind: 'request', channel: 'draw' } }
  const p = value(
    plan([unit('sim'), { ...group([frame], 'view'), pause: 'independent' }], {
      sim: work(),
      frame: work(),
    }),
  )
  const s = value(p.open(bindings()))
  value(s.setPaused(['root'], true))
  const draw = { ...request(0), clock: 'display', channel: 'draw' }
  assert.equal(value(s.advance(draw)).notices.length, 1)
  assert.equal(value(s.advance(draw)).notices.length, 0)
  assert.equal(value(s.advance({ ...draw, seq: 2 })).notices.length, 1)
  assert.equal(value(s.advance(request(500000))).notices.length, 0)
  value(s.setPaused(['root'], false))
  assert.equal(value(s.advance(request(125000))).notices.length, 1)
})
test('restoring cannot pause only part of a shared clock', () => {
  const p = value(plan([group([unit('scan')], 'sensor'), unit('step')], { scan: work(), step: work() }))
  const s = value(p.open(bindings()))
  error(s.setPaused(['root', 'sensor'], true), 'execution.pause')
  const saved = JSON.parse(JSON.stringify(value(s.snapshot())))
  saved.state.paused = ['root.sensor']
  error(p.open(bindings({ scope: { ...scope, generation: 2 } }), saved), 'execution.pause')
})
test('a failed preparation discards the entire turn without losing earlier commitments', () => {
  const p = value(plan([unit('first'), unit('second')], { first: work(), second: work() }))
  const installed: number[] = [],
    dropped: number[] = []
  const s = value(
    p.open(
      bindings({
        prepare: (j) => {
          if (j.work === 'second' && j.ticket.run === 2) throw Error('injected failure')
          return { status: 'ready', outputs: [] }
        },
        commit: (turn) => {
          installed.push(turn[0].ticket.at)
          return { status: 'committed', warnings: [issue('test.observer')] }
        },
        discard: (t) => dropped.push(t.length),
      }),
    ),
  )
  const r = value(s.advance(request(500000)))
  assert.deepEqual(
    r.notices.map((n) => n.receipt.status),
    ['committed', 'failed'],
  )
  assert.deepEqual(installed, [125000])
  assert.deepEqual(dropped, [2])
  error(s.advance(request(500000)), 'execution.failed')
})
test('pending and completed turns freeze owned records and leave host data detached', () => {
  const p = value(plan([unit('async')], { async: work({}, { result: 'state' }) }))
  const s = value(
    p.open(
      bindings({
        prepare(job) {
          assertFrozen(job)
          return { status: 'pending' }
        },
        commit(turn) {
          assertFrozen(turn)
          return { status: 'committed', warnings: [issue('sample.warning', { context: { count: 1 } })] }
        },
      }),
    ),
  )
  const wait = value(s.advance({ ...request(250000), maxTurns: 1 }))
  assertFrozen(wait)
  const [ticket] = wait.pending
  const raw = { ...stamp(ticket.at, 1), scope: { ...scope }, source: [...ticket.path, 'result'] }
  const report = value(s.complete({ ticket, result: { status: 'ready', outputs: [raw] } }))
  assertFrozen(report)
  assert.equal(report.waiting[0].reason, 'budget')
  raw.source.pop()
  raw.scope.id = 'changed'
  const [output] = report.notices[0].outputs
  assert.deepEqual(output.source, [...ticket.path, 'result'])
  assert.equal(output.scope.id, scope.id)
  s.dispose()
})

test('new input cannot alter previously issued reads; pending or stale completions have no authority', () => {
  const p = value(plan([unit('async')], { async: work() }))
  const s = value(p.open(bindings({ prepare: () => ({ status: 'pending' }) })))
  const q = request(125000),
    [ticket] = value(s.advance(q)).pending
  error(s.snapshot(), 'execution.pending')
  error(s.advance({ ...q, seq: 2 }), 'execution.pending')
  error(s.advance({ ...q, through: 250000 }), 'execution.request')
  const result = { status: 'ready', outputs: [] } as const
  error(
    s.complete({ ticket: { ...ticket, scope: { ...scope, generation: 2 } }, result }),
    'execution.staleCompletion',
  )
  const r = value(
    s.complete({ ticket, result: { status: 'failed', retry: true, error: issue('test.failure') } }),
  )
  assert.equal(r.notices.length, 1)
  const second = value(s.advance(q)).pending[0]
  assert.deepEqual(second, { ...ticket, attempt: 2 })
  error(s.complete({ ticket, result }), 'execution.staleCompletion')
  assert.equal(value(s.complete({ ticket: second, result })).notices.length, 1)
  s.dispose()
  error(s.advance(q), 'execution.closed')
})
test('cut pins both producer time and revision across retries', () => {
  const mapped: Unit = {
    ...unit('consume', 8, { level: { mode: 'hold', map: 'map', from: { port: 'level' } } }),
    clock: 'view',
    when: { kind: 'request', channel: 'frame' },
  }
  const p = value(
    plan(
      [mapped],
      { consume: work({ level: 'state' }) },
      { level: { clock: 'sim', contract: 'state' } },
      { map: { from: 'sim', to: 'view' } },
    ),
  )
  const s = value(p.open(bindings({ sources: { level: { scope: source, source: ['level'] } } })))
  const q = { ...request(0), clock: 'view', channel: 'frame' }
  error(s.advance(q), 'execution.clock')
  const cuts = { level: { scope: source, through: 42, revision: 41 } }
  assert.equal(value(s.advance({ ...q, cuts })).waiting[0].reason, 'input')
  const inputs = [stamp(41, 41, 'level')]
  error(s.advance({ ...q, seq: 2, cuts, inputs: [stamp(42, 42, 'level')] }), 'execution.clock')
  const accepted = value(s.advance({ ...q, seq: 2, cuts, inputs }))
  assert.deepEqual(accepted.notices[0].turn[0].reads.level, inputs[0])
  const oldCut = { level: { ...cuts.level, revision: 0 } }
  error(s.advance({ ...q, seq: 3, cuts: oldCut }), 'execution.historyLost')
})
for (const first of [true, false]) {
  test(`a missing frame input preserves other deadlines (request ${first ? 'first' : 'last'})`, () => {
    const frame: Unit = {
      ...unit('frame', 8, { level: { mode: 'hold', map: 'map', from: { port: 'level' } } }),
      when: { kind: 'request', channel: 'frame' },
    }
    const event: Unit = { ...unit('event'), when: { kind: 'event', from: { port: 'press' } } }
    const due = [event, unit('tick')]
    const p = value(
      plan(
        first ? [frame, ...due] : [...due, frame],
        { frame: work({ level: 'state' }), event: work(), tick: work() },
        { level: { clock: 'world', contract: 'state' }, press: { clock: 'sim', contract: 'hit' } },
        { map: { from: 'world', to: 'sim' } },
      ),
    )
    const b = bindings({
      sources: {
        level: { scope: source, source: ['level'] },
        press: { scope: source, source: ['press'] },
      },
    })
    const s = value(p.open(b))
    const q = {
      ...request(125000, 1, [stamp(125000, 1)]),
      channel: 'frame',
      cuts: { level: { scope: source, revision: 0, through: 0 } },
    }
    const report = value(s.advance(q))
    assert.deepEqual(report.waiting, [{ path: ['root', 'frame'], reason: 'input', at: 125000 }])
    const next = { ...scope, generation: 2 }
    const restored = value(
      p.open({ ...b, scope: next }, JSON.parse(JSON.stringify(value(s.snapshot())))),
    )
    assert.deepEqual(
      report.notices.map((n) => n.turn.map((j) => j.work)),
      [['event', 'tick']],
    )
    assert.equal(value(restored.nextDue('sim')), 250000)
    assert.equal(value(restored.advance({ ...q, scope: next })).notices.length, 0)
    const pulse = value(
      restored.advance({
        ...q,
        scope: next,
        seq: 2,
        inputs: [{ ...stamp(1, 1, 'level'), clock: 'world' }],
        cuts: { level: { scope: source, revision: 1, through: 1 } },
      }),
    )
    assert.deepEqual(
      pulse.notices.map((n) => n.turn.map((j) => j.work)),
      [['frame']],
    )
  })
}
test('strict predecessor survives a new pulse at the same time', () => {
  const pulse = { kind: 'request', channel: 'tick' } as const
  const p = value(
    plan(
      [
        { ...unit('sense'), when: pulse },
        {
          ...unit('read', 8, {
            old: { mode: 'before', from: { child: 'sense', port: 'value' }, initial: 'seed' },
          }),
          when: pulse,
        },
      ],
      { sense: work({}, { value: 'state' }), read: work({ old: 'state' }) },
    ),
  )
  const s = value(
    p.open(
      bindings({
        initial: { seed: stamp(0, 0) },
        prepare: ({ ticket: t, work }) => ({
          status: 'ready',
          outputs:
            work === 'sense'
              ? [{ at: t.at, scope, clock: 'sim', revision: t.run, source: [...t.path, 'value'] }]
              : [],
        }),
      }),
    ),
  )
  function prev(through: number, seq: number) {
    return value(s.advance({ ...request(through, seq), channel: 'tick' })).notices[0].turn[1].reads.old
  }
  assert.deepEqual(prev(1, 1), { initial: 'seed' })
  assert.equal((prev(2, 2) as Stamp).at, 1)
  assert.equal((prev(2, 3) as Stamp).at, 1)
})

test('a read-only forecast matches the legacy timer on fractional intervals without executing twice', async () => {
  const { compileGame, game, entity, emit, when, seconds } =
    await import('../packages/engine/src/composition/index.ts')
  const rate = frequency(120, seconds(1))
  const legacy = compileGame(game(entity('Clock', when(rate, emit('step'))))).create()
  const p = value(plan([unit('tick', 120)], { tick: work() }))
  let prepared = 0,
    committed = 0
  const s = value(
    p.open(
      bindings({
        prepare: () => {
          prepared++
          return { status: 'ready', outputs: [] }
        },
        commit: () => {
          committed++
          return { status: 'committed', warnings: [] }
        },
      }),
    ),
  )
  for (let i = 1; i <= 120; i++) {
    const expected = Math.floor((i * 1000000 + 60) / 120)
    assert.equal(legacy.snapshot().timers[0].due, expected)
    assert.equal(value(s.nextDue('sim')), expected)
    assert.equal(value(s.nextDue('sim')), expected)
    assert.equal(prepared, i - 1)
    assert.equal(committed, i - 1)
    legacy.advanceTo(expected / 1e6)
    const r = value(s.advance(request(expected, i)))
    assert.equal(r.notices.length, 1)
    assert.equal(r.notices[0].turn[0].ticket.at, expected)
    assert.equal(committed, i)
  }
  legacy.dispose()
  s.dispose()
})

test('validation is detached; invalid aliases and state do not enter an open session', () => {
  const u = { ...unit('sensor'), id: 'reader' }
  const p = value(plan([u], { sensor: work() }))
  u.id = 'other'
  assert.equal(p.document.root.children[0].id, 'reader')
  assert.ok(Object.isFrozen(p.document.root.children))
  const s = value(p.open(bindings()))
  const bad = { ...request(125000), inputs: [stamp(150000, 1)] }
  error(s.advance(bad), 'execution.source')
  const r = value(s.advance(request(125000)))
  assert.equal(r.notices.length, 1)
  const saved = JSON.parse(JSON.stringify(value(s.snapshot())))
  const next = bindings({ scope: { ...scope, generation: 2 } })
  saved.state.clocks[0].counters[0].phase = 9
  error(p.open(next, saved), 'execution.snapshot')
  const other = value(plan([unit('other')], { other: work() }))
  error(other.open(next, value(s.snapshot())), 'execution.snapshot')
  error(
    p.open(next, { ...value(s.snapshot()), scope: { ...scope, generation: -1 } }),
    'execution.snapshot',
  )
  const loop = group([]) as { children: (Unit | Group)[] } & Group
  loop.children.push(loop)
  error(plan([loop], {}), 'declaration.cycle')
})

test('retries may not replace a downstream job’s previous selection', () => {
  const p = value(
    plan(
      [
        unit('measure'),
        unit('archive', 8, { input: { mode: 'same', from: { child: 'measure', port: 'meter' } } }),
      ],
      { measure: work({}, { meter: 'state' }), archive: work({ input: 'state' }) },
    ),
  )
  const attempts: number[] = []
  const session = value(
    p.open(
      bindings({
        prepare: ({ ticket: t, work }) => {
          if (work === 'measure')
            return {
              status: 'ready',
              outputs: [
                { scope, clock: 'sim', source: [...t.path, 'meter'], revision: t.attempt, at: t.at },
              ],
            }
          attempts.push(t.attempt)
          if (t.attempt === 1) return { status: 'failed', error: issue('test.busy'), retry: true }
          return { status: 'ready', outputs: [] }
        },
      }),
    ),
  )
  const q = request(125000)
  value(session.advance(q))
  const retry = value(session.advance(q)).notices[0]
  assert.equal(retry.receipt.status, 'failed')
  assert.deepEqual(attempts, [1])
})

test('a failed same-time producer emits no committed record and never invokes its dependent', () => {
  const p = value(
    plan(
      [
        unit('sense'),
        unit('display', 8, { sample: { mode: 'same', from: { child: 'sense', port: 'raw' } } }),
      ],
      { sense: work({}, { raw: 'state' }), display: work({ sample: 'state' }) },
    ),
  )
  const prepared: string[] = []
  const s = value(
    p.open(
      bindings({
        prepare: (job) => {
          prepared.push(job.work)
          return { status: 'ready', outputs: [] }
        },
      }),
    ),
  )
  const [notice] = value(s.advance(request(125000))).notices
  assert.deepEqual(prepared, ['sense'])
  assert.equal(notice.receipt.status, 'failed')
  assert.equal(notice.receipt.error.code, 'execution.missing')
  assert.deepEqual(notice.outputs, [])
})

test('disposal while preparing or observing a commit prevents all later effects', () => {
  for (const phase of ['prepare', 'commit']) {
    const p = value(plan([unit('tick')], { tick: work() }))
    let commits = 0,
      discarded = 0
    let dispose: () => void
    const s = value(
      p.open(
        bindings({
          prepare() {
            if (phase === 'prepare') dispose()
            return { status: 'ready', outputs: [] }
          },
          commit() {
            commits++
            if (phase === 'commit') dispose()
            return { status: 'committed', warnings: [] }
          },
          discard() {
            discarded++
          },
        }),
      ),
    )
    dispose = s.dispose
    const r = value(s.advance(request(500000)))
    assert.equal(commits, phase === 'prepare' ? 0 : 1)
    assert.equal(r.notices.length, commits)
    assert.equal(discarded, phase === 'prepare' ? 1 : 0)
  }
})

test('restoring an owner cannot retain an earlier generation of its local inputs', () => {
  const p = value(
    plan(
      [unit('tick', 8, { pressed: { mode: 'windowOf', from: { port: 'press' } } })],
      { tick: work({ pressed: 'hit' }) },
      { press: { clock: 'sim', contract: 'hit' } },
    ),
  )
  const b = bindings({ sources: { press: { scope, source: ['press'] } } })
  const s = value(p.open(b))
  value(s.advance(request(10000, 1, [{ ...stamp(10000, 1), scope }])))
  const saved = value(s.snapshot())
  const renewed = { ...scope, generation: 2 }
  error(p.open({ ...b, scope: renewed }, saved), 'execution.generation')
  const after = value(
    p.open({ ...b, scope: renewed, sources: { press: { scope: renewed, source: ['press'] } } }, saved),
  )
  const r = value(after.advance({ ...request(125000, 2), scope: renewed }))
  assert.deepEqual(r.notices[0].turn[0].reads.pressed, [{ ...stamp(10000, 1), scope: renewed }])
})

test('feedback requires a seed and no immediate cycle; no implicit conversion of event or timer ports', () => {
  const reads = { from: { child: 'self', port: 'current' } }
  const ops = { self: work({ last: 'state' }, { current: 'state' }) }
  const missing = JSON.parse(
    JSON.stringify(unit('self', 8, { last: { ...reads, mode: 'before', initial: 'seed' } })),
  )
  delete missing.reads.last.initial
  error(plan([missing], ops), 'execution.initial')
  const seeded = value(
    plan([unit('self', 8, { last: { ...reads, mode: 'before', initial: 'seed' } })], ops),
  )
  error(seeded.open(bindings()), 'execution.initial')
  const s = value(
    seeded.open(
      bindings({
        initial: { seed: stamp(0, 0) },
        prepare: ({ ticket: t }) => ({
          status: 'ready',
          outputs: [
            { scope, source: [...t.path, 'current'], at: t.at, revision: t.run, clock: t.clock },
          ],
        }),
      }),
    ),
  )
  const r = value(s.advance(request(250000)))
  assert.deepEqual(r.notices[0].turn[0].reads.last, { initial: 'seed' })
  assert.equal((r.notices[1].turn[0].reads.last as Stamp).at, 125000)
  error(plan([unit('bad', 1001)], { bad: work() }), 'schedule.frequency')
  const watch: Unit = { ...unit('read'), when: { kind: 'event', from: { port: 'level' } } }
  error(
    plan([watch], { read: work() }, { level: { contract: 'state', clock: 'sim' } }),
    'execution.contract',
  )
})

test('wrong output generation, revision, or source fails before commit', () => {
  for (const code of ['output', 'revision', 'port']) {
    let committed = 0
    const p = value(plan([unit('sense')], { sense: work({}, { reading: 'state' }) }))
    const s = value(
      p.open(
        bindings({
          prepare({ ticket }) {
            const sample = {
              scope: code === 'output' ? source : scope,
              source: [...ticket.path, code === 'port' ? 'other' : 'reading'],
              clock: 'sim',
              at: ticket.at,
              revision: 1,
            }
            return { status: 'ready', outputs: code === 'revision' ? [sample, sample] : [sample] }
          },
          commit() {
            committed++
            return { status: 'committed', warnings: [] }
          },
        }),
      ),
    )
    const [failed] = value(s.advance(request(125000))).notices
    assert.equal(failed.receipt.status, 'failed')
    assert.equal(
      failed.receipt.error.code,
      code === 'revision' ? 'execution.revision' : 'execution.output',
    )
    assert.equal(committed, 0)
  }
})

test('internal events run in emission order and terminal work suppresses same-time successors', () => {
  const consumer: Unit = {
    ...unit('consume'),
    when: { kind: 'event', from: { child: 'produce', port: 'pulse' } },
  }
  const p = value(
    plan(
      [
        consumer,
        unit('produce'),
        unit('after', 8, { state: { mode: 'same', from: { child: 'produce', port: 'state' } } }),
      ],
      {
        consume: work(),
        produce: work({}, { pulse: 'hit', state: 'state' }),
        after: work({ state: 'state' }),
      },
    ),
  )
  const s = value(
    p.open(
      bindings({
        prepare({ ticket: t, work }) {
          if (work === 'produce')
            return {
              status: 'ready',
              outputs: ['pulse', 'pulse', 'state'].map((name, i) => ({
                scope,
                source: [...t.path, name],
                clock: 'sim',
                at: t.at,
                revision: i + 1,
              })),
            }
          return { status: 'ready', outputs: [], ...(t.run === 2 && { stop: true as const }) }
        },
      }),
    ),
  )
  const result = value(s.advance(request(500000)))
  assert.deepEqual(
    result.notices[0].turn.map((j) => [j.work, j.cause?.revision]),
    [
      ['produce', undefined],
      ['consume', 1],
      ['consume', 2],
    ],
  )
  assert.equal(result.stopped, true)
  assert.equal(value(s.nextDue('sim')), null)
  const restored = value(p.open(bindings({ scope: { ...scope, generation: 2 } }), value(s.snapshot())))
  assert.equal(value(restored.nextDue('sim')), null)
})
