import assert from 'node:assert/strict'
import test from 'node:test'
import { input, pattern, device } from 'everlight-engine'
import type { Result } from 'everlight-engine/result'
function get<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function code(r: Result<unknown>) {
  return r.ok ? null : r.error.code
}
const jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
const sprint = input.action('Sprint', { type: 'boolean' })
const key = 'keyboard.Space',
  shift = 'keyboard.ShiftLeft'
const raw = (sequence: number, atUs: number, value: unknown, channel = key, sourceId = 'Keyboard') => ({
  sourceId,
  sourceEpoch: 1,
  sequence,
  atUs,
  channel,
  value,
})
const doc = input.define({
  actions: [jump, sprint],
  contexts: [
    input.context('Character', {
      mappings: [
        input.bind('jumpKey', key, jump, pattern.pressed()),
        input.bind('sprint', shift, sprint, pattern.hold({ ms: 200 })),
        input.bind('jump2', 'keyboard.ArrowUp', jump),
      ],
    }),
  ],
})
const plan = get(input.compile(doc))
const open = (options: input.Options = {}) => get(input.open(plan, options))
const events = (s: input.Session) => get(s.read()).map((e) => [e.actionId, e.phase, e.atUs])
const moved = get(
  input.patch(doc, [
    {
      context: 'Character',
      id: 'jumpKey',
      before: doc.contexts[0].mappings[0],
      after: input.bind('jumpKey', 'keyboard.KeyJ', jump),
    },
  ]),
)

test('I11 · split keyboard with independent membership and a paused target', () => {
  let current = true
  const runs = ['A', 'B'].flatMap((scope) =>
    [key, 'keyboard.ArrowUp'].map((channel, i) =>
      open({ scope, channels: [channel], player: 'p' + (i + 1), record: true }),
    ),
  )
  const router = input.route(
    runs.map((session) => ({
      session,
      current: () => session.scope !== 'A' || current,
      channels: [session.player === 'p1' ? key : 'keyboard.ArrowUp'],
    })),
    true,
  )
  for (const [i, ch] of [key, 'keyboard.ArrowUp'].entries())
    assert.equal(router.submit(raw(i + 1, i + 1, true, ch)).length, 2)
  for (const s of runs) {
    if (s.scope === 'A') get(s.setPaused(true, 3))
    get(s.advance(3))
    assert.equal(s.state('Jump')?.active, s.scope === 'B')
  }
  for (const [i, ch] of [key, 'keyboard.ArrowUp'].entries()) {
    const delivery = router.submit(raw(i + 3, 4, false, ch))
    assert.deepEqual(
      delivery.map((d) => code(d.result)),
      ['input.paused', null],
    )
  }
  for (const s of runs) {
    get(s.advance(4))
    assert.equal(get(s.read()).at(-1)?.phase, s.scope === 'A' ? 'canceled' : 'completed')
  }
  current = false
  assert.equal(code(router.submit(raw(5, 6, true))[0].result), 'input.generation')
  const b = runs[2]
  get(b.advance(6))
  assert.equal(b.state('Jump')?.active, true)
  assert.deepEqual(
    get(input.replay(plan, b.recording(), { scope: 'B', player: 'p1', channels: [key] })),
    get(b.read()),
  )
})
test('I12 · injection checks capability and player at entry and dispatch', () => {
  const req = {
    actionId: 'Jump',
    sourceId: 'AI',
    sourceEpoch: 1,
    sequence: 1,
    value: true,
    player: 'p1',
    atUs: 3,
  }
  assert.equal(code(open().inject(req)), 'input.forbidden')
  let allow = true
  const s = open({ authorize: () => allow, trace: true })
  assert.equal(code(s.inject({ ...req, player: 'p2' })), 'input.scope')
  get(s.inject(req))
  allow = false
  get(s.advance(3))
  assert.deepEqual(events(s), [])
  assert.equal(s.trace().at(-1)?.reason, 'input.forbidden')
  allow = true
  get(s.inject({ ...req, sequence: 2, atUs: 4 }))
  get(s.advance(4))
  get(s.revoke('AI', 5))
  get(s.advance(5))
  assert.deepEqual(events(s), [
    ['Jump', 'started', 4],
    ['Jump', 'triggered', 4],
    ['Jump', 'canceled', 5],
  ])
  assert.equal(code(s.injectRaw(raw(1, 6, true, key, 'AI'))), 'input.forbidden')
})
test('I14 · isolated preview, hot edit, undo and redo preserve an unrelated deadline', () => {
  const s = open({ record: true })
  get(s.submit(raw(1, 0, true, shift)))
  get(s.submit(raw(2, 10000, true)))
  get(s.advance(50000))
  const modified = structuredClone(doc)
  modified.contexts[0].mappings[2].order = 2
  get(s.edit(modified, 1))
  get(s.advance(70000))
  get(s.edit(moved, 2, true))
  assert.equal(s.revision, 2)
  assert.equal(s.state('Jump')!.active, true)
  get(s.advance(100000))
  get(s.edit(moved, 2))
  get(s.submit(raw(3, 110000, false)))
  get(s.submit(raw(4, 120000, true, 'keyboard.KeyJ')))
  get(s.submit(raw(5, 130000, false, 'keyboard.KeyJ')))
  get(s.advance(140000))
  get(s.undo(3))
  get(s.advance(160000))
  get(s.redo(4))
  get(s.advance(200000))
  assert.equal(s.revision, 5)
  assert.deepEqual(events(s), [
    ['Sprint', 'started', 0],
    ['Jump', 'started', 10000],
    ['Jump', 'triggered', 10000],
    ['Jump', 'canceled', 100000],
    ['Jump', 'started', 120000],
    ['Jump', 'triggered', 120000],
    ['Jump', 'completed', 130000],
    ['Sprint', 'triggered', 200000],
  ])
  assert.deepEqual(get(input.replay(plan, s.recording())), get(s.read()))
})
test('I15 · rejected candidates do not publish any state', () => {
  const s = open({ migrate: () => false })
  get(s.submit(raw(1, 0, true, shift)))
  get(s.advance(50000))
  get(s.submit(raw(2, 120000, true)))
  get(s.submit(raw(3, 130000, false)))
  const before = s.diagnostics()
  const cycle = structuredClone(doc)
  cycle.contexts[0].active = input.active('Character')
  assert.equal(code(s.edit(cycle, 1)), 'input.cycle')
  assert.equal(code(s.edit({ ...doc, version: 2 }, 1)), 'input.schema')
  assert.equal(code(s.edit(moved, 1)), 'input.migration')
  assert.deepEqual(s.diagnostics(), before)
  get(s.advance(200000))
  assert.equal(get(s.read()).filter((e) => e.phase === 'triggered').length, 2)
  const other = open()
  get(other.edit(moved, 1))
  assert.equal(code(other.edit(doc, 1)), 'input.stale')
  assert.deepEqual(other.plan.document, moved)
})
test('I16 · snapshot at 150/200, seek, independent semantic and raw replay', () => {
  for (const scope of ['A', 'B']) {
    const options = { scope, record: true }
    const s = open(options)
    get(s.submit(raw(1, 0, true, shift)))
    get(s.submit(raw(2, 250000, false, shift)))
    get(s.advance(150000))
    const start = JSON.parse(JSON.stringify(get(s.snapshot())))
    assert.equal(s.diagnostics().nextDue, 200000)
    get(s.advance(200000))
    const fired = get(s.snapshot())
    get(s.advance(250000))
    const full = get(s.read())
    assert.deepEqual(
      full.map((e) => e.atUs),
      [0, 200000, 250000],
    )
    for (const saved of [start, fired]) {
      const r = get(input.restore(plan, saved, options))
      get(r.advance(250000))
      assert.deepEqual(get(r.read()), full)
    }
    for (const throughUs of [150000, 199000, 200000, 250000])
      for (const speed of [0.5, 2])
        for (const kind of ['raw', 'semantic'] as const) {
          assert.deepEqual(
            get(input.replay(plan, s.recording(), { scope, speed, kind, throughUs })),
            full.filter((e) => e.atUs <= throughUs),
          )
        }
    assert.equal(
      code(input.restore(plan, { ...start, checksum: 'x' }, options)),
      'execution.bundle.checksum',
    )
    const missing = s.recording()
    missing.commands.splice(0, 1)
    assert.equal(input.replay(plan, missing, { scope }).ok, false)
    assert.deepEqual(get(input.replay(plan, missing, { scope, kind: 'semantic' })), full)
  }
})
test('I17 · pressure never removes an accepted edge and rejected up cancels a held action', () => {
  const s = open({ capacity: 2, trace: true, record: true })
  get(s.submit(raw(1, 1, true)))
  get(s.submit(raw(2, 2, [2, 1], 'mouse.Delta')))
  assert.equal(code(s.submit(raw(3, 3, false))), 'input.capacity')
  get(s.advance(3))
  assert.deepEqual(events(s), [
    ['Jump', 'started', 1],
    ['Jump', 'triggered', 1],
    ['Jump', 'canceled', 3],
  ])
  assert.equal(s.metrics()['input.events.processed'], 2)
  assert.deepEqual(get(input.replay(plan, s.recording())), get(s.read()))
  const late = open({ retention: 2 })
  get(late.submit(raw(1, 1, true)))
  get(late.submit(raw(2, 2, false)))
  get(late.advance(2))
  const missed = late.read()
  if (missed.ok) assert.fail()
  assert.equal(missed.error.code, 'input.cursorGap')
  assert.deepEqual(missed.error.context, { first: 1, last: 1 })
  assert.equal(get(late.read(1)).length, 2)
})
test('I18 · public external adapter supplies a normalized scalar, separation cancels', () => {
  const catalog = device.define('RacingWheel', {
    channels: { steering: { type: 'scalar', range: [-1, 1], rawRange: [-1000, 1000] } },
  })
  const steer = input.action('Steer', { type: 'scalar' })
  const document = input.define({
    actions: [steer],
    contexts: [
      input.context('Drive', { mappings: [input.bind('wheel', 'RacingWheel.steering', steer)] }),
    ],
  })
  const plan = get(input.compile(document, catalog)),
    s = get(input.open(plan, { record: true }))
  const adapter = device.adapter({
    catalog,
    sourceId: 'wheel',
    sourceEpoch: 1,
    emit: (sample) => get(s.submit(sample)),
    disconnect: (id, e, t) => get(s.disconnect(id, e, t)),
  })
  get(adapter.submit('RacingWheel.steering', 0, 0))
  get(adapter.submit('RacingWheel.steering', 500, 1))
  get(s.advance(1))
  assert.equal(s.state('Steer')!.value, 0.5)
  adapter.close(2)
  get(s.advance(2))
  assert.equal(s.state('Steer')!.value, 0)
  assert.equal(get(s.read()).at(-1)!.phase, 'canceled')
  assert.deepEqual(get(input.replay(plan, s.recording())), get(s.read()))
})
test('I19 · stable mapping overrides, missing ID and reset', () => {
  const user: input.Profile = {
    version: 1,
    player: 'p1',
    base: 1,
    overrides: { 'Old.shift': { toggle: true }, 'Old.stale': { toggle: true } },
  }
  const result = get(
    input.profile(doc, {
      base: 2,
      player: 'p1',
      user: JSON.parse(JSON.stringify(user)),
      aliases: { 'Old.shift': 'Character.sprint' },
    }),
  )
  assert.deepEqual(result.orphans, ['Old.stale'])
  const reset = get(input.profile(doc, { base: 2, player: 'p1' }))
  for (const [p, at] of [
    [result.plan, [0, 30]],
    [reset.plan, []],
  ] as const) {
    const s = get(input.open(p))
    for (const [i, t] of [0, 10, 30, 40].entries())
      get(s.submit(raw(i + 1, t * 1000, i % 2 === 0, shift)))
    get(s.advance(50000))
    assert.deepEqual(
      get(s.read())
        .filter((e) => ['triggered', 'completed'].includes(e.phase))
        .map((e) => e.atUs / 1000),
      at,
    )
  }
  assert.equal(code(input.profile(doc, { base: 2, player: 'p2', user })), 'input.scope')
})

test('I09/I10 · loss of either partner cancels a chord, even on separate devices', () => {
  const combo = input.define({
    actions: [jump],
    contexts: [
      input.context('C', { mappings: [input.bind('combo', 'mouse.Left', jump, pattern.chord(shift))] }),
    ],
  })
  for (const reason of ['disconnect', 'block', 'revoke']) {
    const s = get(input.open(get(input.compile(combo))))
    get(s.submit(raw(1, 0, true, shift)))
    get(s.submit(raw(1, 1, true, 'mouse.Left', 'Mouse')))
    get(s.advance(1))
    assert.equal(s.state('Jump')!.active, true)
    if (reason === 'disconnect') get(s.disconnect('Keyboard', 1, 2))
    else if (reason === 'block') get(s.block([shift], 2))
    else get(s.revoke('Keyboard', 2))
    get(s.advance(2))
    assert.equal(s.state('Jump')!.active, false)
    assert.equal(get(s.read()).at(-1)!.phase, 'canceled')
  }
})
test('I03 · malformed repeat bit cannot suppress a release', () => {
  const s = open()
  get(s.submit(raw(1, 0, true)))
  get(s.submit({ ...raw(2, 1, false), repeat: true }))
  get(s.advance(1))
  assert.equal(s.state('Jump')!.active, false)
})
test('I05 · simultaneous deadlines use stable plan priority before admission order', () => {
  const hold = pattern.hold({ ms: 20 })
  const d = input.define({
    actions: [jump, sprint],
    contexts: [
      input.context('Low', { priority: 1, mappings: [input.bind('first', key, jump, hold)] }),
      input.context('High', { priority: 10, mappings: [input.bind('second', shift, sprint, hold)] }),
    ],
  })
  const s = get(input.open(get(input.compile(d))))
  get(s.submit(raw(1, 0, true)))
  get(s.submit(raw(2, 0, true, shift)))
  get(s.advance(20000))
  assert.deepEqual(
    get(s.read())
      .filter((e) => e.phase === 'triggered')
      .map((e) => e.actionId),
    ['Sprint', 'Jump'],
  )
})
test('I14 · changing an action type invalidates outstanding semantic contributions', () => {
  const s = open({ authorize: () => true })
  get(s.inject({ actionId: 'Jump', sourceId: 'AI', sourceEpoch: 1, sequence: 1, value: true, atUs: 0 }))
  get(s.advance(1))
  get(s.edit(input.define({ actions: [input.action('Jump', { type: 'vector2' })], contexts: [] }), 1))
  assert.equal(s.state('Jump')!.active, false)
  assert.deepEqual(s.state('Jump')!.value, [0, 0])
  assert.equal(get(s.read()).at(-1)!.phase, 'canceled')
})
test('I19 · private stick sensitivity, dead zone and inversion do not mutate the default', () => {
  const stick = input.action('Look', { type: 'vector2' })
  const base = input.define({
    actions: [stick],
    contexts: [input.context('UI', { mappings: [input.bind('look', 'gamepad.LeftStick', stick)] })],
  })
  const user: input.Profile = {
    version: 1,
    base: 1,
    player: 'p1',
    overrides: { 'UI.look': { deadZone: 0.2, invert: true, scale: 2 } },
  }
  for (const player of ['p1', 'p2']) {
    const profile = get(
      input.profile(base, { player, base: 2, user: player === 'p1' ? user : undefined }),
    )
    const s = get(input.open(profile.plan, { player }))
    get(s.submit(raw(1, 0, [0.4, 0], 'gamepad.LeftStick', 'Pad')))
    get(s.advance(1))
    assert.equal((s.state('Look')!.value as number[])[0], player === 'p1' ? -0.5 : 0.4)
  }
})

test('I14 · a live axis is recalculated in place and semantic replay includes value changes', () => {
  const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
  const base = input.define({
    actions: [move],
    contexts: [input.context('Walk', { mappings: [input.bind('stick', 'gamepad.LeftStick', move)] })],
  })
  const p = get(input.compile(base))
  const s = get(input.open(p, { record: true }))
  get(s.submit(raw(1, 0, [0.4, 0], 'gamepad.LeftStick')))
  get(s.advance(0))
  const edited = structuredClone(base)
  edited.contexts[0].mappings[0].transform = { scale: 2 }
  get(s.edit(edited, 1))
  assert.deepEqual(s.state('Move')!.value, [0.8, 0])
  get(s.undo(2))
  assert.deepEqual(s.state('Move')!.value, [0.4, 0])
  assert.equal(s.metrics()['input.plan.cache.hits'], 1)
  const seen = get(s.read())
  assert.deepEqual(
    seen.map((e) => e.phase),
    ['started', 'triggered', 'ongoing', 'ongoing'],
  )
  for (const kind of ['raw', 'semantic'] as const)
    assert.deepEqual(get(input.replay(p, s.recording(), { kind })), seen)
})
test('I13/I16 · a restored held injection and queue need current host grants', () => {
  for (const semantic of [false, true])
    for (const queued of [false, true]) {
      const options = { authorize: () => true }
      const s = open(options)
      if (semantic)
        get(
          s.inject({
            actionId: 'Jump',
            atUs: 1,
            sourceId: 'Test',
            sourceEpoch: 1,
            sequence: 1,
            value: true,
          }),
        )
      else get(s.injectRaw(raw(1, 1, true)))
      get(s.advance(queued ? 0 : 1))
      const bundle = get(s.snapshot())
      assert.equal(code(input.restore(plan, bundle)), 'input.forbidden')
      const restored = get(input.restore(plan, bundle, options))
      get(restored.advance(2))
      assert.equal(restored.state('Jump')!.active, true)
    }
})
test('I17 · a wrapped event ring preserves cursor order through retention changes', () => {
  const s = open({ retention: 4 })
  for (let i = 1; i <= 6; i++) get(s.submit(raw(i, i, i % 2 === 1)))
  get(s.advance(6))
  assert.deepEqual(
    get(s.read(5)).map((e) => e.sequence),
    [6, 7, 8, 9],
  )
  const restored = get(input.restore(plan, get(s.snapshot()), { retention: 3 }))
  assert.equal(code(restored.read(5)), 'input.cursorGap')
  assert.deepEqual(
    get(restored.read(6)).map((e) => e.sequence),
    [7, 8, 9],
  )
  get(restored.submit(raw(7, 7, true)))
  get(restored.advance(7))
  assert.deepEqual(
    get(restored.read(8)).map((e) => e.sequence),
    [9, 10, 11],
  )
  get(restored.snapshot())
})

test('I04/I16 · temporal transforms keep their own histories across restore, zero elapsed time and repeated values', () => {
  for (const [time, expected] of [
    [{ op: 'smooth', alpha: 0.5 }, [0.25, 0.5, 0.75, 0.875]],
    [{ op: 'integrate', unit: 'seconds' }, [0, 0.125, 0.125, 0.625]],
    [{ op: 'differentiate', unit: 'seconds' }, [0, 1, 1, 0]],
  ] as const) {
    const move = input.action('Move', { type: 'vector2' })
    const p = get(
      input.compile(
        input.define({
          actions: [move],
          contexts: [
            input.context('C', {
              mappings: [input.bind('move', 'gamepad.LeftStick', move, { transform: { time } })],
            }),
          ],
        }),
      ),
    )
    let s = get(input.open(p, { record: true }))
    for (const [i, at] of [0, 500000, 500000, 1000000].entries())
      get(
        s.submit(
          raw(
            i + 1,
            at,
            [
              [0.25, 0],
              [0.75, 0],
              [1, 0],
              [1, 0],
            ][i],
            'gamepad.LeftStick',
          ),
        ),
      )
    get(s.advance(0))
    assert.deepEqual(s.state('Move')?.value, [expected[0], 0])
    get(s.advance(500000))
    assert.deepEqual(s.state('Move')?.value, [expected[2], 0])
    if (time.op === 'smooth') assert.deepEqual(s.state('Move')?.previousValue, [expected[1], 0])
    s = get(input.restore(p, get(s.snapshot()), { record: true }))
    get(s.advance(1000000))
    assert.deepEqual(s.state('Move')?.value, [expected[3], 0])
    assert.deepEqual(get(input.replay(p, s.recording())), get(s.read()))
  }
})
test('I09 · explicit analog inheritance transfers held samples without a second physical press', () => {
  const walk = input.action('Walk', { type: 'vector2' }),
    drive = input.action('Drive', { type: 'vector2' })
  for (const inherit of [true, false]) {
    const p = get(
      input.compile(
        input.define({
          actions: [walk, drive],
          contexts: [
            input.context('Foot', { mappings: [input.bind('move', 'gamepad.LeftStick', walk)] }),
            input.context('Car', {
              active: input.source('Driving'),
              priority: 10,
              mappings: [input.bind('steer', 'gamepad.LeftStick', drive, { inherit })],
            }),
          ],
        }),
      ),
    )
    const s = get(input.open(p, { bindings: { Driving: { revision: 0, value: false } } }))
    get(s.submit(raw(1, 0, [0.5, 0], 'gamepad.LeftStick')))
    get(s.advance(0))
    get(s.commit({ Driving: { revision: 1, value: true } }, 1))
    get(s.advance(1))
    assert.equal(s.state('Walk')?.active, false)
    assert.deepEqual(s.state('Drive')?.value, inherit ? [0.5, 0] : [0, 0])
    get(s.submit(raw(2, 2, [0, 0], 'gamepad.LeftStick')))
    get(s.advance(2))
    assert.equal(s.state('Drive')?.active, false)
  }
})
test('I09 · removed and surviving mappings release independently on a propagated press', () => {
  const alt = input.action('Alt', { type: 'boolean' })
  const plan = get(
    input.compile(
      input.define({
        actions: [jump, alt],
        contexts: [
          input.context('Always', { mappings: [input.bind('jump', key, jump)] }),
          input.context('Open', {
            active: input.source('Visible'),
            consume: 'propagate',
            priority: 10,
            mappings: [input.bind('extra', key, alt)],
          }),
        ],
      }),
    ),
  )
  const s = get(input.open(plan, { bindings: { Visible: { revision: 0, value: true } } }))
  get(s.submit(raw(1, 0, true)))
  get(s.advance(0))
  get(s.commit({ Visible: { revision: 1, value: false } }, 1))
  get(s.submit(raw(2, 2, false)))
  get(s.advance(2))
  assert.deepEqual(
    get(s.read())
      .slice(-2)
      .map((e) => [e.actionId, e.phase]),
    [
      ['Alt', 'canceled'],
      ['Jump', 'completed'],
    ],
  )
})
