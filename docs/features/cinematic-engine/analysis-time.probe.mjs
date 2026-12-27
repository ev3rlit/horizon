// node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-time.probe.mjs
// tsx resolves package names through this checkout's tsconfig paths.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as engine from 'everlight-engine'
import { time } from 'everlight-engine/time'
import { frequency, seconds } from 'everlight-engine/composition'
import { compileExecution } from 'everlight-engine/execution'
import { EngineFault, issue, ok } from 'everlight-engine/result'
import { curve } from 'everlight-engine/curves'
import { clip } from '@everlight/motion'
import { openMotion } from '@everlight/motion-runtime'
import { compileShop, seed, take } from '../../../tests/world-hosting/fixture.mjs'
import { cash, items, stock } from '../../../tests/network-counter.ts'

const scope = { id: 'view', generation: 1 }
const producer = { id: 'world', generation: 1 }
const scale = (numerator, denominator, tick) => time.scale({ numerator, denominator }, 0, tick)
const sourceAt = (at) => ({ at, value: at - 6480 })
const source = (...ticks) => ({ clock: 'game', hz: 60, samples: ticks.map(sourceAt) })
const frame = (at) => ({ clock: 'view', hz: 24, at })

test('T1 · 108 s at 60 Hz, 24 fps and 48 kHz', (t) => {
  const live = source(6480, 6481, 6482)
  assert.equal(time.resample(live, frame(2592), 'linear').value, 0)
  const held = time.resample(live, frame(2593), 'hold')
  assert.equal(held.value, 2)
  assert.equal(held.age, 1 / 120)
  assert.throws(() => time.resample(live, frame(2593), 'linear'), /time.bracket/)
  assert.throws(() => time.resample(live, frame(2593), 'hold', 0.008), /time.stale/)
  const replay = time.resample(source(6482, 6483), frame(2593), 'linear')
  assert.deepEqual([replay.sourceAt, replay.nextAt, replay.value], [6482, 6483, 2.5])
  assert.equal(scale(48000, 24, 2592), 5184000)
  assert.equal(scale(48000, 24, 2593), 5186000)
  assert.throws(() => time.resample(live, { ...frame(2592), hz: 24000 / 1001 }, 'hold'), /time.clock/)
  const fractional = time.resample(
    source(6486, 6487),
    {
      clock: 'film',
      hz: 24000,
      at: 2592 * 1001,
    },
    'linear',
  )
  assert.ok(Math.abs(fractional.value - 6.48) < 1e-12)
  const audio = (n) => scale(48000 * 1001, 30000, n)
  assert.deepEqual(
    Array.from({ length: 5 }, (_, i) => audio(i + 1) - audio(i)),
    [1602, 1601, 1602, 1601, 1602],
  )
  t.diagnostic(JSON.stringify({ held, replay, fractional, audioAfterFive: audio(5) }))
})

function plan(when, mode, mapped = true) {
  const contract = mode === 'windowOf' ? 'event' : 'value'
  const reads = mode ? { x: { from: { port: 'x' }, mode, ...(mapped && { map: 'observe' }) } } : {}
  const child = { kind: 'unit', id: 'view', work: 'read', clock: 'view', when, reads }
  return compileExecution(
    {
      version: 1,
      sources: mode ? { x: { clock: 'game', contract } } : {},
      maps: mapped ? { observe: { from: 'game', to: 'view' } } : {},
      root: {
        id: 'root',
        kind: 'group',
        pause: 'inherit',
        children: [child],
        inputs: mode ? { x: { port: 'x' } } : {},
        outputs: {},
      },
    },
    {
      contracts: { value: 'value', event: 'event' },
      work: {
        read: {
          executor: 'cpu',
          inputs: mode ? { x: contract } : {},
          outputs: {},
          effects: [],
          writes: [],
        },
      },
    },
  )
}
function open(p, prepare = () => ({ status: 'ready', outputs: [] })) {
  return take(
    p.open({
      scope,
      sources: p.document.sources.x ? { x: { scope: producer, source: ['x'] } } : {},
      initial: {},
      authorize: () => ok({}),
      prepare,
      commit: () => ({ status: 'committed', warnings: [] }),
      discard() {},
    }),
  )
}
function denied(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}

test('T2 · absolute 24000/1001 scheduler and half-microsecond error bound', (t) => {
  denied(plan(frequency(1, seconds(1001 / 24000))), 'schedule.window')
  const session = open(take(plan(frequency(24000, seconds(1001)))))
  try {
    let n = 0
    const first = []
    for (let seq = 1; seq <= 11; seq++) {
      const through = Math.min(seq * 100_000_000, 1_001_000_000)
      const { notices } = take(
        session.advance({ scope, clock: 'view', through, seq, inputs: [], cuts: {} }),
      )
      for (const { turn, receipt } of notices) {
        assert.equal(receipt.status, 'committed')
        const us = turn[0].ticket.at
        n++
        if (n <= 3) first.push(us)
        // Independent integral reference: 2002 samples at 48 kHz per frame.
        assert.ok(Math.abs(us * 48000 - n * 2002 * 1_000_000) <= 24000)
      }
    }
    assert.equal(n, 24000)
    assert.deepEqual(first, [41708, 83417, 125125])
    t.diagnostic(JSON.stringify({ n, first }))
  } finally {
    session.dispose()
  }
})

test('T3 · producer boundary, consumer clock and retry identity', (t) => {
  const trigger = { kind: 'request', channel: 'frame' }
  denied(plan(trigger, 'hold', false), 'execution.clock')
  denied(plan(trigger, 'windowOf'), 'execution.cadence')
  denied(plan(frequency(24), 'windowOf'), 'execution.clock')
  const p = take(plan(trigger, 'hold'))
  const stamp = (tick) => ({
    scope: producer,
    clock: 'game',
    source: ['x'],
    at: scale(1_000_000, 60, tick),
    revision: tick,
  })
  const request = (tick) => {
    const x = stamp(tick)
    return {
      scope,
      clock: 'view',
      channel: 'frame',
      through: scale(1_000_000, 24, 2593),
      seq: 1,
      inputs: [x],
      cuts: { x: { scope: producer, through: x.at, revision: tick } },
    }
  }
  const attempts = []
  const session = open(p, (job) => {
    attempts.push([job.ticket.attempt, job.reads.x.revision])
    return attempts.length === 1
      ? { status: 'failed', error: issue('test.busy'), retry: true }
      : { status: 'ready', outputs: [] }
  })
  const permissive = open(p)
  try {
    const q = request(6482)
    denied(session.advance({ ...q, cuts: {} }), 'execution.clock')
    denied(session.advance({ ...q, inputs: [stamp(6483)] }), 'execution.clock')
    assert.equal(take(session.advance(q)).notices[0].receipt.status, 'failed')
    denied(session.advance(request(6483)), 'execution.request')
    assert.equal(take(session.advance(q)).notices[0].receipt.status, 'committed')
    assert.deepEqual(attempts, [
      [1, 6482],
      [2, 6482],
    ])
    assert.equal(take(session.advance(q)).notices.length, 0)
    denied(session.advance({ ...q, seq: 2, through: 108_000_000 }), 'execution.request')
    const later = take(permissive.advance(request(6483))).notices[0].turn[0].reads.x
    assert.ok(later.at > q.through)
    assert.equal(later.revision, 6483)
    t.diagnostic(JSON.stringify({ frameUs: q.through, attempts, permissiveCutUs: later.at }))
  } finally {
    session.dispose()
    permissive.dispose()
  }
})

const grip = clip.marker('grip', 0.5)
const board = clip.define(
  2,
  {
    seat: curve.keyframes(
      [
        { x: 0, y: 0 },
        { x: 2, y: 1 },
      ],
      's',
      'ratio',
    ),
  },
  [grip],
)
const rules = [clip.event(grip, { action: 'grip' })]
const query = (a, b) => clip.event(board, a, b, rules)

test('T4 · two placements and both directions return indistinguishable local marker data', (t) => {
  const placements = [0, 12]
  assert.deepEqual(
    placements.map((start) => clip.sample(board, (18 - start) / 24).seat),
    [0.375, 0.125],
  )
  // The caller maps the parent window to local seconds. No placement data enters clip.event.
  const hits = (a, b) =>
    placements.flatMap((start) =>
      query(a - start / 24, b - start / 24).map((marker) => ({ start, marker })),
    )
  const candidates = hits(0, 1).map(({ marker }) => marker)
  assert.deepEqual(hits(0, 1), [...hits(0, 0.5), ...hits(0.5, 1)])
  assert.deepEqual(candidates[0], candidates[1])
  assert.deepEqual(candidates[0], query(13 / 24, 12 / 24)[0])
  assert.deepEqual(query(0.5, 0.5), [])
  const parent = placements.map((start, i) => start + candidates[i].at * 24)
  assert.deepEqual(parent, [12, 24])
  const run = (scoped) =>
    openMotion(
      {
        revision: 'take',
        hz: 60,
        initial: 0,
        step: (_, tick) => ({
          state: tick,
          events: hits((tick - 1) / 60, tick / 60).map(({ start, marker }) => ({
            ...marker,
            id: scoped ? start + '.' + marker.id : marker.id,
          })),
        }),
      },
      scope,
    )
  const session = run(false),
    unique = run(true)
  try {
    assert.throws(() => session.advance(1_000_000, 1), /motion.event/)
    assert.deepEqual(session.read(), { tick: 59, state: 59, pending: candidates.slice(0, 1) })
    unique.advance(1_000_000, 1)
    assert.equal(unique.read().tick, 60)
    assert.deepEqual(
      unique.read().pending.map((e) => e.id),
      ['0.grip', '12.grip'],
    )
    t.diagnostic(JSON.stringify({ parent, local: candidates, duplicate: 'motion.event' }))
  } finally {
    session.dispose()
    unique.dispose()
  }
})

test('T5 · motion outbox acknowledgment is separate from command admission and finality', (t) => {
  const { plan } = compileShop(engine, { history: 2, rate: 60 })
  const outputs = []
  const { room, session } = take(
    plan.open('shop', 'test', {
      seed,
      onOutput: ({ output }) => outputs.push([output.name, output.value]),
    }),
  )
  const live = engine.runtime.host(session)
  const [world] = live.list()
  const state = () => [stock, cash, items].map((key) => live.read(world, key))
  let attempts = 0
  const motion = openMotion(
    {
      revision: 'take',
      hz: 60,
      initial: 0,
      transient: ['test.busy'],
      step: (before) => {
        attempts++
        if (attempts === 1) throw new EngineFault(issue('test.busy'))
        return { state: before + 1, events: [{ id: 'first.grip', payload: 2 }] }
      },
    },
    scope,
  )
  try {
    const conn = take(room.commands.join('left', 'Ada'))
    assert.throws(() => motion.advance(16667, 1), /test.busy/)
    assert.deepEqual(motion.read(), { tick: 0, state: 0, pending: [] })
    motion.advance(16667, 1)
    motion.advance(16667, 1)
    assert.equal(attempts, 2)
    const { pending } = motion.read()
    assert.equal(pending.length, 1)
    const [cue] = pending
    motion.acknowledge([cue.id])
    assert.equal(motion.read().pending.length, 0)
    assert.equal(take(room.commands.inspect(conn.scope.participantId)).acceptedThrough, 0)
    const request = {
      version: 2,
      scope: conn.scope,
      epoch: conn.epoch,
      kind: 'submit',
      sequence: 1,
      id: 'buy',
      value: cue.payload,
    }
    // The probe explicitly forwards the value as an authenticated, separate game request.
    for (let i = 0; i < 2; i++) assert.equal(take(conn.exchange(request)).kind, 'accepted')
    assert.equal(live.inspect(world).pending, 1)
    assert.deepEqual(state(), [8, 20, 0])
    live.step(world)
    const next = take(room.commands.reconnect(conn.scope.participantId))
    const lookup = { version: 2, scope: next.scope, epoch: next.epoch, kind: 'lookup', request }
    const final = take(next.exchange(lookup))
    assert.deepEqual(take(next.exchange(lookup)), final)
    assert.deepEqual([final.kind, final.status], ['final', 'applied'])
    assert.deepEqual(state(), [6, 12, 2])
    assert.deepEqual(outputs, [['supplied', 2]])
    // Negative control: the same business payload in a new envelope is another purchase.
    const replayed = { ...request, scope: next.scope, epoch: next.epoch, sequence: 2 }
    assert.equal(take(next.exchange(replayed)).kind, 'accepted')
    live.step(world)
    assert.deepEqual(state(), [4, 4, 4])
    assert.deepEqual(outputs, [
      ['supplied', 2],
      ['supplied', 2],
    ])
    t.diagnostic(
      JSON.stringify({
        attempts,
        result: final.status,
        step: final.step,
        originalEpoch: final.requestEpoch,
        lookupEpoch: final.epoch,
        afterNewSequence: state(),
      }),
    )
  } finally {
    motion.dispose()
    take(room.close())
  }
})
