import assert from 'node:assert/strict'
import test from 'node:test'
import * as input from 'everlight-engine/input'
import * as pattern from 'everlight-engine/pattern'
import type { Result } from 'everlight-engine/result'

function get<T>(result: Result<T>) {
  if (!result.ok) assert.fail(result.error.code)
  return result.value
}
const seed = 0x5eed05

function key(sequence: number, atUs: number, channel = 'keyboard.Space') {
  return { sourceId: 'keys', sourceEpoch: 1, sequence, atUs, channel, value: sequence % 2 === 1 }
}

// Expectations come from the alternating edges, independently of the engine's cuts and state.
function checkEdges(events: input.ActionEvent[], times: number[]) {
  const expected = times.flatMap((atUs, i) =>
    (i % 2 ? ['completed'] : ['started', 'triggered']).map((phase) => [
      phase,
      atUs,
      Math.floor(i / 2) + 1,
      phase === 'triggered',
      [i + 1],
    ]),
  )
  assert.deepEqual(
    events.map((e) => [e.phase, e.atUs, e.lifetime, e.after, e.causes.map((c) => c.sequence)]),
    expected,
  )
  assert.deepEqual(
    events.map((e) => e.sequence),
    expected.map((_, i) => i + 1),
  )
}

test('I02 · independent event ledger rejects a lost lifetime despite an unchanged final value', () => {
  const jump = input.action('Jump', { type: 'boolean' })
  const plan = get(
    input.compile(
      input.define({
        actions: [jump],
        contexts: [
          input.context('Character', {
            mappings: [input.bind('jumpKey', 'keyboard.Space', jump, pattern.pressed())],
          }),
        ],
      }),
    ),
  )
  let state = seed,
    time = 0
  const random = Array.from({ length: 128 }, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    time += state >>> 29
    return time
  })
  for (const times of [[1000, 3000, 5000, 7000], [1000, 1000, 1000, 1000], random]) {
    for (const full of [true, false]) {
      const s = get(input.open(plan, { seed, full, capacity: 256, retention: 256 }))
      times.forEach((t, i) => get(s.submit(key(i + 1, t))))
      for (const t of full ? [10000] : [...new Set(times), 10000]) get(s.advance(t))
      const events = get(s.read())
      assert.equal(s.state('Jump')?.value, false)
      checkEdges(events, times)
      assert.throws(() => checkEdges([], times), assert.AssertionError)
      const lost = events.slice(0, -3)
      assert.equal(lost.at(-1)?.after, false)
      assert.throws(() => checkEdges(lost, times), assert.AssertionError)
      s.close()
    }
  }
})

test('I16 · independent hold clock rejects a duplicate deadline and isolates missing raw provider revisions', () => {
  const sprint = input.action('Sprint', { type: 'boolean' })
  const channel = 'keyboard.ShiftLeft'
  const plan = get(
    input.compile(
      input.define({
        actions: [sprint],
        contexts: [
          input.context('Character', {
            active: input.source('Energy'),
            mappings: [input.bind('hold', channel, sprint, pattern.hold({ ms: 200 }))],
          }),
        ],
      }),
    ),
  )
  const check = (events: input.ActionEvent[]) =>
    assert.deepEqual(
      events.map((e) => [
        e.phase,
        e.atUs,
        e.sequence,
        e.lifetime,
        e.causes.map((c) => [c.sequence, c.deadline]),
      ]),
      [
        ['started', 0, 1, 1, [[1, undefined]]],
        ['triggered', 200000, 2, 1, [[1, 200000]]],
        ['completed', 250000, 3, 1, [[2, undefined]]],
      ],
    )
  for (const scope of ['A', 'B']) {
    const bindings = { Energy: { revision: 1, value: true } }
    const options = { scope, seed, bindings, record: true }
    const s = get(input.open(plan, options))
    get(s.submit(key(1, 0, channel)))
    get(s.submit(key(2, 250000, channel)))
    get(s.advance(150000))
    const saved = [get(s.snapshot())]
    assert.equal(s.diagnostics().nextDue! - s.throughUs, 50000)
    const change = { Energy: { revision: 2, value: true } }
    get(s.commit(change))
    get(s.advance(200000))
    saved.push(get(s.snapshot()))
    get(s.advance(250000))
    const events = get(s.read())
    check(events)
    for (const [i, snapshot] of saved.entries()) {
      const r = get(
        input.restore(plan, JSON.parse(JSON.stringify(snapshot)), {
          ...options,
          bindings: i ? change : bindings,
        }),
      )
      if (!i) get(r.commit(change))
      get(r.advance(250000))
      assert.deepEqual(get(r.advance(250000)).events, [])
      check(get(r.read()))
      r.close()
    }
    const duplicate = [events[0], events[1], events[1], events[2]].map((e, i) => ({
      ...e,
      sequence: i + 1,
    }))
    assert.throws(() => check(duplicate), assert.AssertionError)
    for (const speed of [0.5, 2]) {
      for (const kind of ['raw', 'semantic'] as const)
        check(get(input.replay(plan, s.recording(), { scope, kind, speed })))
    }
    if (scope === 'A')
      for (const initial of [true, false]) {
        const broken = s.recording()
        const update = broken.commands.find((c) => c.kind === 'bindings')
        assert.ok(update)
        Reflect.deleteProperty((initial ? broken.bindings : update.values).Energy, 'revision')
        const replay = input.replay(plan, broken, { scope })
        assert.equal(replay.ok ? 'accepted' : replay.error.code, 'input.incomplete')
        check(get(input.replay(plan, broken, { scope, kind: 'semantic', bindings })))
        const cursor: Pick<input.Session, 'read'> = get(
          input.playback(plan, broken, { scope, bindings, authorizeReplay: () => false }),
        )
        const denied: Result<input.ActionEvent[]> = cursor.read()
        assert.equal(denied.ok ? 'accepted' : denied.error.code, 'input.forbidden')
      }
    s.close()
  }
})

test('I11 · replacing the paused world leaves the menu and each other player’s replay independent', () => {
  const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
  const confirm = input.action('Confirm', { type: 'boolean' })
  const channels = ['keyboard.KeyW', 'keyboard.ArrowUp']
  const plan = get(
    input.compile(
      input.define({
        actions: [move, confirm],
        contexts: [
          input.context('Common', {
            mappings: [
              ...channels.map((channel, i) =>
                input.bind('forward' + i, channel, move, { transform: { direction: [0, 1] } }),
              ),
              input.bind('confirm', 'keyboard.Space', confirm, pattern.pressed()),
            ],
          }),
        ],
      }),
    ),
  )
  const world = (scope: string, generation = 1) =>
    channels.map((channel, i) =>
      get(
        input.open(plan, {
          scope,
          generation,
          player: 'p' + (i + 1),
          channels: [channel],
          record: true,
        }),
      ),
    )
  const A = world('A'),
    B = world('B')
  const menu = get(input.open(plan, { scope: 'Menu', channels: ['keyboard.Space'] }))
  let generation = 1
  const router = input.route(
    [
      ...[...A, ...B].map((session) => ({
        session,
        channels: [channels[session.player === 'p1' ? 0 : 1]],
        current: () => session.scope === 'B' || session.generation === generation,
      })),
      { session: menu, channels: ['keyboard.Space'] },
    ],
    true,
  )
  for (const [i, channel] of channels.entries()) {
    const results = router.submit({ ...key(i + 1, (i + 1) * 1000, channel), value: true })
    assert.deepEqual(
      results.map((d) => [d.scope, d.player, d.result.ok]),
      [
        ['A', 'p' + (i + 1), true],
        ['B', 'p' + (i + 1), true],
      ],
    )
  }
  for (const s of [...A, ...B]) {
    get(s.advance(2000))
    assert.deepEqual(s.state('Move')?.value, [0, 1])
    if (s.scope === 'A') get(s.setPaused(true, 3000))
    get(s.advance(3000))
  }
  for (const [i, t] of [3100, 3200].entries()) {
    const delivery = router.submit({ ...key(i + 1, t), sourceId: 'menuKeys' })
    assert.deepEqual(
      delivery.map((d) => [d.scope, d.result.ok]),
      [['Menu', true]],
    )
  }
  const requests = get(menu.advance(4000)).events.filter((e) => e.phase === 'triggered')
  assert.deepEqual(
    requests.map((e) => [e.actionId, e.atUs]),
    [['Confirm', 3100]],
  )
  for (const [i, channel] of channels.entries()) {
    const results = router.submit({ ...key(i + 3, 4000, channel), value: false })
    assert.deepEqual(
      results.map((d) => (d.result.ok ? 'accepted' : d.result.error.code)),
      ['input.paused', 'accepted'],
    )
  }
  for (const s of [...A, ...B]) {
    get(s.advance(5000))
    const events = get(s.read())
    assert.deepEqual(
      events.map((e) => e.phase),
      ['started', 'triggered', s.scope === 'A' ? 'canceled' : 'completed'],
    )
    assert.equal(events.at(-1)?.atUs, s.scope === 'A' ? 3000 : 4000)
    assert.deepEqual(s.state('Move')?.contributors, [])
    if (s.scope === 'B') {
      // The other player's samples are intentionally absent from this recording.
      const options = { scope: 'B', player: s.player }
      const unassigned = input.replay(plan, s.recording(), options)
      assert.equal(unassigned.ok ? 'accepted' : unassigned.error.code, 'input.gap')
      const assigned = [channels[s.player === 'p1' ? 0 : 1]]
      assert.deepEqual(
        get(input.replay(plan, s.recording(), { ...options, channels: assigned })),
        events,
      )
    }
  }
  const next = world('A', ++generation)
  const old = router.submit(key(5, 6000, channels[0]))[0].result
  assert.equal(old.ok ? 'accepted' : old.error.code, 'input.generation')
  for (const s of next) {
    assert.deepEqual(get(s.advance(6000)).events, [])
    assert.equal(s.state('Move')?.active, false)
  }
  for (const s of [...A, ...B, ...next, menu]) s.close()
})
