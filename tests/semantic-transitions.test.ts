import assert from 'node:assert/strict'
import test from 'node:test'
import { device, input, operation, pattern, query } from 'everlight-engine'
import type { Result } from 'everlight-engine/result'

function get<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function code(result: Result<unknown>) {
  return result.ok ? null : result.error.code
}

function send(
  session: input.Session,
  sequence: number,
  atUs: number,
  channel: string,
  value: boolean,
  sourceId = 'Keyboard',
) {
  get(session.submit({ sourceId, sourceEpoch: 1, sequence, atUs, channel, value }))
}

test('I07/I23 · losing a query grant invalidates indirect contexts at each same-time cut', () => {
  const drive = input.action('Drive', { type: 'boolean' })
  const walk = input.action('Walk', { type: 'boolean' })
  const occupancy = operation.collection.some(
    query.rows('Seats', { driver: 'Driver' }),
    operation.compare.equals(operation.field('driver'), input.playerSlot()),
  )
  const plan = get(
    input.compile(
      input.define({
        actions: [drive, walk],
        contexts: [
          // An unavailable higher priority route must also close the fallback.
          input.context('Vehicle', {
            priority: 10,
            active: input.active('Occupant'),
            mappings: [input.bind('drive', 'keyboard.KeyW', drive)],
          }),
          input.context('Occupant', { active: occupancy, mappings: [] }),
          input.context('Character', {
            consume: 'fallback',
            mappings: [input.bind('walk', 'keyboard.KeyW', walk)],
          }),
        ],
      }),
    ),
  )
  function run(full: boolean) {
    const s = get(
      input.open(plan, {
        bindings: { Seats: { revision: 0, generation: 1, value: [{ Driver: 1 }] } },
        full,
      }),
    )
    send(s, 1, 0, 'keyboard.KeyW', true)
    get(s.advance(0))
    const cutoff = s.diagnostics().cut
    const states = [
      { revision: 1, generation: 1, authorized: false },
      { revision: 2, generation: 2, authorized: false },
      { revision: 3, generation: 2, value: [] },
      { revision: 4, generation: 2, value: [{ Driver: 1 }] },
    ].map((Seats) => {
      const c = get(s.commit({ Seats }, 0))
      return [c.Occupant, c.Vehicle, s.state('Drive')!.active, s.diagnostics().cut - cutoff]
    })
    send(s, 2, 1, 'keyboard.KeyW', false)
    send(s, 3, 2, 'keyboard.KeyW', true)
    send(s, 4, 3, 'keyboard.KeyW', false)
    get(s.advance(3))
    return { states, events: get(s.read()) }
  }
  const result = run(false)
  assert.deepEqual(result, run(true))
  assert.deepEqual(result.states, [
    [null, null, false, 1],
    [null, null, false, 2],
    [false, false, false, 3],
    [true, true, false, 4],
  ])
  assert.deepEqual(
    result.events.map((e) => [e.actionId, e.phase, e.atUs, e.lifetime]),
    [
      ['Drive', 'started', 0, 1],
      ['Drive', 'triggered', 0, 1],
      ['Drive', 'canceled', 0, 1],
      ['Drive', 'started', 2, 2],
      ['Drive', 'triggered', 2, 2],
      ['Drive', 'completed', 3, 2],
    ],
  )
})

test('I07/I23 · unknown OR switches dependencies and drops the unused branch on recovery', () => {
  const plan = get(
    input.compile(
      input.define({
        actions: [],
        contexts: [
          input.context('Vehicle', {
            active: { op: 'or', args: [input.active('Seat'), input.source('Override')] },
            mappings: [],
          }),
          input.context('Seat', { active: input.source('Driving'), mappings: [] }),
        ],
      }),
    ),
  )
  const enabled = { revision: 0, value: true }
  const s = get(input.open(plan, { bindings: { Driving: enabled, Override: enabled }, trace: true }))
  const reads = () => s.metrics()['input.context.query.reads']
  const decide = (values: input.Bindings) => get(s.commit(values, 0)).Vehicle
  assert.equal(reads(), 1)
  assert.equal(decide({ Driving: { revision: 1, authorized: false } }), true)
  assert.equal(reads(), 2)
  assert.equal(decide({ Override: { revision: 1, value: false } }), null)
  assert.equal(decide({ Driving: { revision: 2, value: true } }), true)
  const before = reads()
  assert.equal(decide({ Override: { revision: 2, value: true } }), true)
  assert.equal(reads(), before)
  assert.deepEqual(
    s
      .trace()
      .filter((t) => t.context === 'Vehicle')
      .map((t) => t.active),
    [true, true, null, true],
  )
})

test('I07 · direct readers preserve short circuits, declaration order and active counts after restore', () => {
  const plan = get(
    input.compile(
      input.define({
        actions: [],
        contexts: [
          input.context('Drive', {
            active: { op: 'or', args: [input.source('Seat'), input.source('Override')] },
            mappings: [],
          }),
          input.context('Common', { mappings: [] }),
          input.context('Assist', { active: input.source('Override'), mappings: [] }),
        ],
      }),
    ),
  )
  let s = get(input.open(plan, { trace: true }))
  try {
    const check = (values: input.Bindings, expected: (boolean | null)[], readers: string[]) => {
      const first = s.trace().length
      const decisions = get(s.commit(values, 0))
      assert.deepEqual([decisions.Drive, decisions.Common, decisions.Assist], expected)
      assert.equal(s.metrics()['input.context.active'], expected.filter((v) => v === true).length)
      assert.deepEqual(
        s
          .trace()
          .slice(first)
          .filter((t) => t.kind === 'context')
          .map((t) => t.context),
        readers,
      )
    }
    const on = { revision: 1, value: true }
    const off = { revision: 2, value: false }
    check({ Seat: on, Override: on }, [true, true, true], ['Drive', 'Assist'])
    check({ Other: on }, [true, true, true], [])
    check({ Override: off }, [true, true, false], ['Assist'])
    const saved = get(s.snapshot())
    assert.equal(code(input.restore(plan, saved)), 'input.scope')
    const bindings = { Seat: on, Override: off, Other: on }
    const copy = get(input.restore(plan, saved, { trace: true, bindings }))
    s.close()
    s = copy
    check({ Seat: off }, [false, true, false], ['Drive'])
    check({ Override: { revision: 3, authorized: false } }, [null, true, null], ['Drive', 'Assist'])
    check({ Override: { revision: 4, value: true } }, [true, true, true], ['Drive', 'Assist'])
  } finally {
    s.close()
  }
})

test('I14/I23 · retaining a context ID cannot transfer hysteresis across sources or generations', () => {
  const sprint = input.action('Sprint', { type: 'boolean' })
  const doc = (name: string) =>
    input.define({
      actions: [sprint],
      contexts: [
        input.context('Ready', {
          active: input.hysteresis(name, 0.6, 0.4),
          mappings: [input.bind('sprint', 'keyboard.ShiftLeft', sprint, pattern.hold({ ms: 200 }))],
        }),
      ],
    })
  const s = get(
    input.open(get(input.compile(doc('Energy'))), {
      bindings: {
        Energy: { revision: 0, generation: 1, value: 0.65 },
        Stamina: { revision: 0, generation: 1, value: 0.5 },
      },
    }),
  )
  send(s, 1, 0, 'keyboard.ShiftLeft', true)
  get(s.advance(0))
  assert.equal(get(s.commit({ Energy: { revision: 1, generation: 1, value: 0.5 } }, 1)).Ready, true)
  get(s.edit(doc('Stamina'), 1))
  assert.equal(s.contexts().Ready, false)
  assert.equal(s.diagnostics().nextDue, null)
  const change = (revision: number, generation: number, value: number) =>
    get(s.commit({ Stamina: { revision, generation, value } }, 1)).Ready
  assert.equal(change(1, 1, 0.6), true)
  assert.equal(change(2, 1, 0.5), true)
  assert.equal(change(3, 2, 0.5), false)
  get(s.advance(200000))
  assert.deepEqual(
    get(s.read()).map((e) => [e.phase, e.atUs]),
    [
      ['started', 0],
      ['canceled', 1],
    ],
  )
})

test('I08/I14 · editing priorities while held delivers release only to the original owners', () => {
  const move = input.action('Move', { type: 'boolean' })
  const look = input.action('Look', { type: 'boolean' })
  const menu = input.action('Menu', { type: 'boolean' })
  const key = 'keyboard.Space'
  const doc = (edited: boolean) =>
    input.define({
      actions: [move, look, menu],
      contexts: [
        input.context('Character', {
          priority: edited ? 0 : 20,
          consume: 'propagate',
          mappings: [input.bind('move', key, move)],
        }),
        input.context('Camera', {
          priority: 10,
          consume: 'propagate',
          mappings: [input.bind('look', key, look)],
        }),
        input.context('Inventory', {
          priority: 30,
          active: edited,
          consume: 'propagate',
          mappings: [input.bind('open', key, menu, pattern.released())],
        }),
      ],
    })
  const s = get(input.open(get(input.compile(doc(false))), { trace: true }))
  try {
    send(s, 1, 1, key, true)
    get(s.advance(1))
    get(s.edit(doc(true), s.revision))
    send(s, 2, 2, key, false)
    assert.deepEqual(
      get(s.advance(2)).events.map((e) => [e.actionId, e.phase]),
      [
        ['Look', 'completed'],
        ['Move', 'completed'],
      ],
    )
    assert.deepEqual(
      s
        .trace()
        .filter((t) => t.kind === 'mapping' && t.atUs === 2)
        .map((t) => t.mapping),
      ['Camera.look', 'Character.move'],
    )
    send(s, 3, 3, key, true)
    send(s, 4, 4, key, false)
    const next = get(s.advance(4)).events
    assert.ok(next.some((e) => e.actionId === 'Menu' && e.phase === 'triggered'))
  } finally {
    s.close()
  }
})

test('I08–I10 · block and unblock before a shared deadline cancel only the affected owners', () => {
  const jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
  const sprint = input.action('Sprint', { type: 'boolean' })
  const confirm = input.action('Confirm', { type: 'boolean' })
  const space = 'keyboard.Space',
    shift = 'keyboard.ShiftLeft',
    south = 'gamepad.South'
  const plan = get(
    input.compile(
      input.define({
        actions: [jump, sprint, confirm],
        contexts: [
          input.context('Inventory', {
            priority: 100,
            active: input.source('Visible'),
            mappings: [input.bind('ok', space, confirm, pattern.released())],
          }),
          input.context('Character', {
            mappings: [
              input.bind('jump', space, jump),
              input.bind('pad', south, jump),
              input.bind('sprint', shift, sprint, pattern.hold({ ms: 200 })),
            ],
          }),
        ],
      }),
    ),
  )
  const s = get(input.open(plan, { bindings: { Visible: { revision: 0, value: false } } }))
  send(s, 1, 0, shift, true)
  send(s, 2, 1, space, true)
  send(s, 1, 2, south, true, 'Pad')
  get(s.advance(2))
  assert.equal(s.state('Jump')!.contributors.length, 2)
  // Admit releases first. Controls still precede both the hold deadline and the releases.
  send(s, 3, 200000, shift, false)
  send(s, 4, 200000, space, false)
  get(s.block([space, shift], 200000))
  get(s.block([], 200000))
  get(s.commit({ Visible: { revision: 1, value: true } }, 200000))
  assert.equal(s.diagnostics().nextDue, null)
  assert.equal(s.state('Jump')!.contributors.length, 1)
  assert.equal(s.state('Jump')!.active, true)
  send(s, 2, 200001, south, false, 'Pad')
  send(s, 5, 200002, space, true)
  send(s, 6, 200003, space, false)
  get(s.advance(200003))
  assert.deepEqual(
    get(s.read()).map((e) => [e.actionId, e.phase, e.atUs]),
    [
      ['Sprint', 'started', 0],
      ['Jump', 'started', 1],
      ['Jump', 'triggered', 1],
      ['Sprint', 'canceled', 200000],
      ['Jump', 'completed', 200001],
      ['Confirm', 'started', 200003],
      ['Confirm', 'triggered', 200003],
      ['Confirm', 'completed', 200003],
    ],
  )
})

test('I14/I15 · a 256-key rotation publishes all changes at once and keeps unrelated state', () => {
  const count = 256
  const ids = Array.from({ length: count }, (_, i) => i)
  const panel = device.define('Panel', {
    channels: Object.fromEntries(ids.map((i) => ['Key' + i, { type: 'boolean' }])),
  })
  const catalog = device.combine(device.catalog, panel)
  const hotkeys = ids.map((i) => input.action('Slot' + i, { type: 'boolean' }))
  const sprint = input.action('Sprint', { type: 'boolean' })
  const mappings = hotkeys.map((action, i) => input.bind('slot' + i, 'Panel.Key' + i, action))
  const original = input.define({
    actions: [...hotkeys, sprint],
    contexts: [
      input.context('Panel', { mappings }),
      input.context('Character', {
        active: input.hysteresis('Energy', 0.6, 0.4),
        mappings: [input.bind('sprint', 'keyboard.ShiftLeft', sprint, pattern.hold({ ms: 200 }))],
      }),
    ],
  })
  const plan = get(input.compile(original, catalog))
  const edits = mappings.map((before, i) => ({
    context: 'Panel',
    id: before.id,
    before,
    after: { ...before, from: 'Panel.Key' + ((i + 1) % count) },
  }))
  const moved = get(input.patch(original, edits))
  let failMigration = true
  const s = get(
    input.open(plan, {
      record: true,
      bindings: { Energy: { revision: 0, value: 0.7 } },
      migrate() {
        if (failMigration) throw new Error('migration refused')
        return true
      },
    }),
  )
  send(s, 1, 0, 'keyboard.ShiftLeft', true)
  let sequence = 0
  for (const [atUs, value] of [
    [10, true],
    [80, false],
    [90, true],
    [100, false],
  ] as const)
    for (const i of ids) send(s, ++sequence, atUs, 'Panel.Key' + i, value, 'Board')
  get(s.advance(50))
  get(s.commit({ Energy: { revision: 1, value: 0.5 } }, 50))
  const pending = s.state('Sprint')
  const before = s.diagnostics()
  const log = s.recording()
  const first = get(s.read()).at(-1)!.sequence
  assert.equal(before.nextDue, 200000)
  assert.equal(before.queued, 3 * count)
  assert.equal(pending!.state, 'pending')
  const stale = structuredClone(edits)
  stale.at(-1)!.before.from = 'Panel.Key0'
  const rejected = input.patch(original, stale)
  assert.ok(!rejected.ok)
  assert.equal(rejected.error.code, 'input.stale')
  assert.deepEqual(rejected.error.path, ['changes', count - 1, 'before'])
  assert.deepEqual(original.contexts[0].mappings, mappings)
  const wrong = structuredClone(moved)
  wrong.contexts[0].mappings.at(-1)!.from = 'Panel.Missing'
  const invalid = s.edit(wrong, 1)
  assert.ok(!invalid.ok)
  assert.equal(invalid.error.code, 'input.channel')
  assert.deepEqual(invalid.error.path, ['contexts', 0, 'mappings', count - 1, 'from'])
  assert.equal(code(s.edit(moved, 1)), 'input.migration')
  get(s.edit(moved, 1, true))
  assert.equal(s.revision, 1)
  assert.equal(s.plan, plan)
  assert.deepEqual(s.diagnostics(), before)
  assert.deepEqual(s.recording(), log)
  assert.ok(hotkeys.every((a) => s.state(a.id)?.active))
  failMigration = false
  get(s.edit(moved, 1))
  assert.equal(s.revision, 2)
  assert.deepEqual(s.state('Sprint'), pending)
  assert.equal(s.contexts().Character, true)
  assert.equal(s.diagnostics().nextDue, 200000)
  const canceled = get(s.read(first))
  assert.equal(canceled.length, count)
  assert.deepEqual(new Set(canceled.map((e) => e.actionId)), new Set(hotkeys.map((a) => a.id)))
  assert.ok(canceled.every((e) => e.phase === 'canceled' && e.atUs === 50))
  const cursor = canceled.at(-1)!.sequence
  get(s.advance(80))
  assert.deepEqual(get(s.read(cursor)), [])
  get(s.advance(100))
  const rotated = get(s.read(cursor))
  assert.deepEqual(
    rotated.filter((e) => e.phase === 'triggered').map((e) => e.actionId),
    ids.map((i) => hotkeys[(i + count - 1) % count].id),
  )
  assert.equal(rotated.filter((e) => e.phase === 'completed').length, count)
  assert.ok(hotkeys.every((a) => s.state(a.id)?.state === 'idle'))
  get(s.undo(2))
  get(s.redo(3))
  get(s.advance(200000))
  assert.deepEqual(
    get(s.read(rotated.at(-1)!.sequence)).map((e) => [
      e.actionId,
      e.phase,
      e.atUs,
      e.revision,
      e.lifetime,
    ]),
    [['Sprint', 'triggered', 200000, 4, 1]],
  )
  assert.equal(s.diagnostics().nextDue, null)
})

test('I15 · competing edits during migration can publish only one plan from a revision', () => {
  const jump = input.action('Jump', { type: 'boolean' })
  const doc = (channel: string) =>
    input.define({
      actions: [jump],
      contexts: [input.context('Play', { mappings: [input.bind('jump', channel, jump)] })],
    })
  const plan = get(input.compile(doc('keyboard.Space')))
  const first = doc('keyboard.KeyJ'),
    second = doc('keyboard.KeyK')
  let nested: Result<input.Plan> | undefined
  let attempted = false
  const s: input.Session = get(
    input.open(plan, {
      record: true,
      migrate() {
        if (!attempted) {
          attempted = true
          nested = s.edit(first, 1)
        }
        return true
      },
    }),
  )
  const outer = s.edit(second, 1)
  assert.ok(nested)
  assert.notEqual(nested.ok, outer.ok)
  assert.ok(['input.stale', 'input.busy'].includes(code(nested.ok ? outer : nested)!))
  assert.equal(s.revision, 2)
  assert.deepEqual(s.plan.document, nested.ok ? first : second)
  assert.equal(s.recording().commands.filter((c) => c.kind === 'edit').length, 1)
  get(s.undo(2))
  assert.deepEqual(s.plan.document, plan.document)
})
