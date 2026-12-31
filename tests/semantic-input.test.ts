import assert from 'node:assert/strict'
import test from 'node:test'
import { input, pattern, device, operation, query } from 'everlight-engine'
import { declarationReader } from 'everlight-engine/authoring'
import type { Result } from 'everlight-engine/result'
function get<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function code(r: Result<unknown>) {
  return r.ok ? null : r.error.code
}
const jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
const key = 'keyboard.Space',
  pad = 'gamepad.South'
const doc = (trigger: pattern.Pattern = pattern.pressed(), from = key) =>
  input.define({
    actions: [jump],
    contexts: [
      input.context('Character', {
        priority: 10,
        mappings: [
          input.bind('jumpKey', from, jump, trigger),
          input.bind('jumpPad', pad, jump, trigger),
        ],
      }),
    ],
  })
const raw = (sequence: number, atUs: number, value: unknown, channel = key, sourceId = 'Keyboard') => ({
  sourceId,
  sourceEpoch: 1,
  sequence,
  atUs,
  channel,
  value,
})
const open = (d = doc(), opts: input.Options = {}) => get(input.open(get(input.compile(d)), opts))
const phases = (s: input.Session) => get(s.read()).map((e) => e.phase)
const pair = ['started', 'triggered', 'completed']

test('I01, I02 · collect four samples including the first instant, retain per reader', () => {
  for (const [source, ch] of [
    ['Keyboard', key],
    ['Pad', pad],
    ['Virtual', key],
  ]) {
    const s = open()
    get(s.submit(raw(1, 0, true, ch, source)))
    get(s.submit(raw(2, 3000, false, ch, source)))
    get(s.advance(10000))
    assert.deepEqual(phases(s), pair)
    assert.equal(get(s.read())[1].causes[0].sourceId, source)
  }
  for (const times of [
    [1000, 3000, 5000, 7000],
    [1000, 1000, 1000, 1000],
  ]) {
    const s = open(doc(), { requireAck: true })
    times.forEach((t, i) => get(s.submit(raw(i + 1, t, i % 2 === 0))))
    assert.equal(get(s.advance(16000)).processed, 4)
    assert.deepEqual(phases(s), [...pair, ...pair])
    assert.equal(s.state('Jump')?.value, false)
    assert.equal(s.diagnostics().queued, 0)
    assert.equal(s.diagnostics().outstanding, 4)
    const copy = get(
      input.restore(s.plan, JSON.parse(JSON.stringify(get(s.snapshot()))), { requireAck: true }),
    )
    for (const run of [s, copy]) {
      get(run.advance(16667))
      assert.deepEqual(
        get(run.read())
          .filter((e) => e.phase !== 'started')
          .map((e) => e.causes[0].sequence),
        [1, 2, 3, 4],
      )
      get(run.ack(4))
      assert.equal(run.diagnostics().outstanding, 0)
      assert.deepEqual(get(run.advance(16667)).events, [])
    }
  }
  assert.deepEqual(get(open().advance(16000)).events, [])
})

test('I03 · duplicate, conflict, auto-repeat, reversal, closed window', () => {
  const s = open()
  const a = raw(1, 1, true)
  assert.equal(get(s.submit(a)).status, 'accepted')
  assert.equal(get(s.submit(a)).status, 'duplicate')
  assert.equal(code(s.submit({ ...a, value: false })), 'input.conflict')
  get(s.submit({ ...raw(2, 2, true), repeat: true }))
  assert.equal(code(s.submit(raw(3, 1, false))), 'input.order')
  get(s.advance(2))
  assert.equal(code(s.submit(raw(1, 2, true, key, 'Other'))), 'input.late')
  get(s.submit(raw(3, 3, false)))
  get(s.advance(3))
  assert.deepEqual(phases(s), pair)
})
test('I04 · stable direction sum, stick magnitude, composed power curve', () => {
  const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
  const mappings = [
    ...[
      [0, 1],
      [0, -1],
      [1, 0],
    ].map((direction, i) =>
      input.bind('k' + i, ['keyboard.KeyW', 'keyboard.KeyS', 'keyboard.KeyD'][i], move, {
        transform: { direction },
      }),
    ),
    input.bind('stick', 'gamepad.LeftStick', move),
  ]
  const d = input.define({ actions: [move], contexts: [input.context('Walk', { mappings })] })
  for (const [ch, value, expected] of [
    ['keyboard.KeyS', true, [0, 0]],
    ['keyboard.KeyD', true, [Math.SQRT1_2, Math.SQRT1_2]],
    ['gamepad.LeftStick', [0.8, 0], [0.62469505, 0.78086881]],
  ] as const) {
    const s = open(d)
    get(s.submit(raw(1, 0, true, 'keyboard.KeyW')))
    get(s.submit(raw(2, 1, value, ch)))
    get(s.advance(1))
    const actual = s.state('Move')!.value as number[]
    assert.ok(expected.every((x, i) => Math.abs(actual[i] - x) < 1e-6))
  }
  const s = open(d)
  get(s.submit(raw(1, 0, [0.24, 0], 'gamepad.LeftStick')))
  get(s.advance(0))
  assert.deepEqual(s.state('Move')!.value, [0.24, 0])
  const changed = structuredClone(d)
  changed.contexts[0].mappings[3].transform = { deadZone: 0.15, power: 2, scale: 1.2 }
  const curved = open(changed)
  get(curved.submit(raw(1, 1, [0.75, 0], 'gamepad.LeftStick')))
  get(curved.advance(1))
  assert.ok(Math.abs((curved.state('Move')!.value as number[])[0] - 0.59792388) < 1e-6)
})
test('I05 · controls precede timers, timers precede ordinary releases, no sample required', () => {
  for (const t of [199000, 200000, 250000, -1]) {
    const s = open(doc(pattern.hold({ ms: 200 })))
    get(s.submit(raw(1, 0, true)))
    if (t !== 250000) get(s.submit(raw(2, t < 0 ? 200000 : t, false)))
    if (t < 0) get(s.revoke('Keyboard', 200000))
    get(s.advance(250000))
    assert.deepEqual(
      phases(s),
      t < 200000 ? ['started', 'canceled'] : t === 250000 ? pair.slice(0, 2) : pair,
    )
    assert.deepEqual(
      get(s.read())
        .filter((e) => e.phase === 'triggered')
        .map((e) => e.atUs),
      t >= 200000 ? [200000] : [],
    )
  }
})
test('I06 · inclusive sequence window, overlap, multi-tap, simultaneous and periodic deadlines', () => {
  const a = 'keyboard.KeyS',
    b = 'keyboard.KeyD',
    c = 'mouse.Left'
  const times = (trigger: pattern.Pattern, events: [number, string, boolean?][], end = 600) => {
    const s = open(doc(trigger, a))
    events.forEach(([t, k, value = true], i) => get(s.submit(raw(i + 1, t * 1000, value, k))))
    get(s.advance(end * 1000))
    return get(s.read())
      .filter((e) => e.phase === 'triggered')
      .map((e) => e.atUs / 1000)
  }
  const seq = pattern.sequence([a, b, c], { ms: 500 })
  assert.deepEqual(
    times(seq, [
      [0, a],
      [100, b],
      [500, c],
    ]),
    [500],
  )
  assert.deepEqual(
    times(seq, [
      [0, a],
      [100, b],
      [501, c],
    ]),
    [],
  )
  assert.deepEqual(
    times(seq, [
      [1, a],
      [1, b],
      [1, c],
    ]),
    [1],
  )
  assert.deepEqual(
    times(seq, [
      [1, c],
      [1, b],
      [1, a],
    ]),
    [],
  )
  assert.deepEqual(
    times(seq, [
      [0, a],
      [1, a, false],
      [20, a],
      [30, b],
      [510, c],
    ]),
    [510],
  )
  for (const overlap of [false, true])
    assert.deepEqual(
      times(pattern.sequence([a, a], { ms: 50 }, overlap), [
        [0, a],
        [1, a, false],
        [10, a],
        [11, a, false],
        [20, a],
      ]),
      overlap ? [10, 20] : [10],
    )
  const tap = pattern.doubleTap({ ms: 50 }, { ms: 100 })
  for (const extra of [0, 1]) {
    assert.deepEqual(
      times(tap, [
        [0, a],
        [50, a, false],
        [150 + extra, a],
        [200 + extra, a, false],
      ]),
      extra ? [] : [200],
    )
    assert.deepEqual(
      times(pattern.simultaneous([a, b], { ms: 10 }), [
        [0, a],
        [10 + extra, b],
      ]),
      extra ? [] : [10],
    )
  }
  assert.deepEqual(
    times(pattern.repeat({ ms: 100 }), [
      [0, a],
      [350, a, false],
    ]),
    [100, 200, 300],
  )
})
test('I07, I23 · query and temporal branches use the bound revision, unknown is not false', () => {
  const current = operation.collection.some(
    query.rows('VehicleOccupancy', { driver: 'Driver' }),
    operation.compare.equals(operation.field('driver'), input.playerSlot()),
  )
  const s = open(
    input.define({
      actions: [],
      contexts: [
        input.context('Vehicle', { active: current, mappings: [] }),
        input.context('Walking', { active: operation.logic.not(current), mappings: [] }),
        input.context('Energy', { active: input.hysteresis('Level', 0.6, 0.4), mappings: [] }),
      ],
    }),
  )
  const cuts = [0, 1, 2, 1].map(
    (Driver, revision) => get(s.commit({ VehicleOccupancy: { revision, value: [{ Driver }] } })).Vehicle,
  )
  assert.deepEqual(cuts, [false, true, false, true])
  const n = s.metrics()['input.context.query.reads']
  get(s.commit({ Other: { revision: 1, value: 9 } }))
  assert.equal(s.metrics()['input.context.query.reads'], n)
  const hidden = get(s.commit({ VehicleOccupancy: { revision: 4, authorized: false } }))
  assert.equal(hidden.Walking, null)
  assert.equal(hidden.Vehicle, null)
  assert.equal(get(s.commit({ VehicleOccupancy: { revision: 5, value: [] } })).Walking, true)
  assert.deepEqual(
    [0.59, 0.6, 0.5, 0.4].map((value, revision) => get(s.commit({ Level: { revision, value } })).Energy),
    [false, true, true, false],
  )
})
test('I08, I09 · control transition cancels once, no activation until release', () => {
  const confirm = input.action('Confirm', { type: 'boolean' })
  const d = doc()
  const full = input.define({
    actions: [jump, confirm],
    contexts: [
      ...d.contexts,
      input.context('Inventory', {
        priority: 100,
        active: input.source('visible'),
        mappings: [input.bind('ok', key, confirm)],
      }),
    ],
  })
  const s = open(full, { bindings: { visible: { revision: 0, value: false } } })
  get(s.submit(raw(1, 1, true)))
  get(s.advance(1))
  get(s.commit({ visible: { revision: 1, value: true } }, 2))
  get(s.commit({ visible: { revision: 2, value: false } }, 3))
  get(s.submit(raw(2, 4, false)))
  get(s.submit(raw(3, 5, true)))
  get(s.submit(raw(4, 6, false)))
  get(s.advance(6))
  assert.deepEqual(phases(s), ['started', 'triggered', 'canceled', ...pair])
  assert.ok(get(s.read()).every((e) => e.actionId === 'Jump'))
  for (const policy of ['matched', 'propagate', 'fallback'] as const) {
    const modified = structuredClone(full)
    modified.contexts[1].consume = policy
    if (policy === 'fallback') modified.contexts[1].priority = 5
    const run = open(modified, { bindings: { visible: { revision: 1, value: true } } })
    get(run.submit(raw(1, 1, true)))
    get(run.advance(1))
    assert.deepEqual(
      get(run.read())
        .filter((e) => e.phase === 'triggered')
        .map((e) => e.actionId),
      policy === 'matched' ? ['Confirm'] : policy === 'propagate' ? ['Confirm', 'Jump'] : ['Jump'],
    )
  }
})
test('I10 · one host closes, the other contributor owns the last release', () => {
  for (const reverse of [false, true])
    for (const forced of [false, true]) {
      const s = open(),
        keys = reverse ? [pad, key] : [key, pad]
      get(s.submit(raw(1, 1, true, keys[0], 'One')))
      get(s.submit(raw(1, 2, true, keys[1], 'Two')))
      get(s.advance(2))
      assert.equal(s.state('Jump')?.contributors.length, 2)
      get(s.disconnect('One', 1, 3))
      if (forced) get(s.disconnect('Two', 1, 3))
      else get(s.submit(raw(2, 4, false, keys[1], 'Two')))
      get(s.advance(3))
      assert.equal(s.state('Jump')?.active, !forced)
      get(s.advance(4))
      assert.deepEqual(phases(s), forced ? ['started', 'triggered', 'canceled'] : pair)
      assert.equal(code(s.submit(raw(2, 5, false, keys[0], 'One'))), 'input.generation')
    }
})
test('I13 · typed literal, JSON, YAML, source path and invalid declarations', () => {
  const d = doc(),
    reader = declarationReader(input.compile)
  assert.equal(device.keyboard(device.Key.W), get(device.source(device.catalog, 'keyboard', 'KeyW')))
  // @ts-expect-error Unsupported keyboard codes must not widen to string.
  assert.throws(() => device.keyboard('KeyWW'), /input.channel/)
  const j = get(reader.json(JSON.stringify(d)))
  const y = get(
    reader.yaml(
      'kind: semanticInput\nversion: 1\nactions: ' +
        JSON.stringify(d.actions) +
        '\ncontexts: ' +
        JSON.stringify(d.contexts),
    ),
  )
  assert.deepEqual(j.document, y.document)
  const invalid = structuredClone(d)
  invalid.contexts[0].mappings[0].from = 'keyboard.KeyWW'
  const r = input.compile(invalid)
  if (r.ok) assert.fail()
  assert.deepEqual(r.error.path, ['contexts', 0, 'mappings', 0, 'from'])
  assert.equal(code(input.compile({ ...d, unknown: 1 })), 'input.field')
  assert.equal(code(input.compile({ ...d, actions: [{ id: 'Jump', type: 'scalar' }] })), 'input.type')
})

test('I02/I03 · every binary history up to length 8 agrees at every split', () => {
  const plan = get(input.compile(doc()))
  let trials = 0
  for (let size = 0; size <= 8; size++)
    for (let bits = 0; bits < 2 ** size; bits++) {
      const values = Array.from({ length: size }, (_, i) => !!(bits & (1 << i)))
      const expected = values.flatMap((down, i) =>
        down === (values[i - 1] ?? false) ? [] : down ? ['started', 'triggered'] : ['completed'],
      )
      for (let split = 0; split <= size; split++) {
        const s = get(input.open(plan))
        for (let i = 0; i < size; i++) {
          if (i === split && split > 0) get(s.advance(i - 1))
          get(s.submit(raw(i + 1, i, values[i])))
        }
        get(s.advance(size))
        assert.deepEqual(phases(s), expected)
        assert.equal(s.state('Jump')?.active, values.at(-1) ?? false)
        s.close()
        assert.equal(s.state('Jump')?.contributors.length, 0)
        trials++
      }
    }
  assert.equal(trials, 4097)
})
test('I06 · match order across keyboard and pointer from one scoped player', () => {
  const a = 'keyboard.KeyS',
    b = 'keyboard.KeyD',
    c = 'mouse.Left'
  const combo = pattern.within({ ms: 500 }, pattern.sequence([a, b, c], { ms: 1000 }))
  const s = open(doc(combo, a))
  get(s.submit(raw(1, 0, true, a)))
  get(s.submit(raw(2, 100000, true, b)))
  get(s.submit(raw(1, 500000, true, c, 'Mouse')))
  get(s.advance(500000))
  assert.deepEqual(phases(s), pair)
  assert.deepEqual(
    get(s.read())[1].causes.map((c) => c.sourceId),
    ['Keyboard', 'Keyboard', 'Mouse'],
  )
})

test('I06 · a stopped game cancels repeats while a paused playback clock keeps the next deadline', () => {
  for (const stop of [false, true]) {
    const s = open(doc(pattern.repeat({ ms: 100 })))
    get(s.submit(raw(1, 0, true)))
    get(s.advance(150000))
    if (stop) get(s.setPaused(true, 150000))
    else {
      get(s.advance(150000))
      get(s.submit(raw(2, 350000, false)))
    }
    get(s.advance(350000))
    assert.deepEqual(
      get(s.read())
        .filter((e) => e.phase === 'triggered')
        .map((e) => e.atUs),
      stop ? [100000] : [100000, 200000, 300000],
    )
    assert.equal(get(s.read()).at(-1)?.phase, stop ? 'canceled' : 'completed')
    assert.equal(s.diagnostics().nextDue, null)
  }
})
test('I08 · ties, group exclusion and partial consumption decide Space and W independently', () => {
  const confirm = input.action('Confirm', { type: 'boolean' })
  const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
  for (const [priority, order, exclusive, expected] of [
    [10, 1, false, ['Confirm', 'Move']],
    [110, 1, false, ['Jump', 'Move']],
    [100, 1, false, ['Confirm', 'Move']],
    [100, 0, false, ['Jump', 'Move']],
    [10, 1, true, ['Confirm']],
  ] as const) {
    const group = exclusive ? { exclusive: 'Control' } : {}
    const s = open(
      input.define({
        actions: [jump, confirm, move],
        contexts: [
          input.context('Inventory', {
            ...group,
            priority: 100,
            order: 0,
            mappings: [input.bind('ok', key, confirm)],
          }),
          input.context('Character', {
            ...group,
            priority,
            order,
            mappings: [
              input.bind('jump', key, jump),
              input.bind('walk', 'keyboard.KeyW', move, { transform: { direction: [0, 1] } }),
            ],
          }),
        ],
      }),
    )
    for (const [i, channel] of [key, 'keyboard.KeyW', key, 'keyboard.KeyW'].entries())
      get(s.submit(raw(i + 1, i + 1, i < 2, channel)))
    get(s.advance(2))
    assert.deepEqual(s.state('Move')?.value, exclusive ? [0, 0] : [0, 1])
    get(s.advance(4))
    assert.deepEqual(
      get(s.read())
        .filter((e) => e.phase === 'triggered')
        .map((e) => e.actionId),
      expected,
    )
    assert.deepEqual(s.state('Move')?.value, [0, 0])
  }
})
