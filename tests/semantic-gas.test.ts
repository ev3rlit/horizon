import assert from 'node:assert/strict'
import test from 'node:test'
import * as gameplay from 'everlight-engine/gameplay'
import * as input from 'everlight-engine/input'
import * as device from 'everlight-engine/device'
import * as pattern from 'everlight-engine/pattern'
import type { Result } from 'everlight-engine/result'

function success<T>(result: gameplay.Result<T>): T {
  if (result.status !== 'Succeeded') throw Error(JSON.stringify(result.failures))
  return result.value
}
function ok<T>(result: Result<T>): T {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}
function fixture(ability: Record<string, unknown> = {}, options: input.Options = {}, separate = false) {
  const definitions = new gameplay.DefinitionRegistry()
  success(
    definitions.prepare({
      schemaVersion: 1,
      kind: 'Ability',
      id: 'Jump',
      data: {
        implementation: { kind: 'Ability', id: 'Jump', version: 1 },
        triggers: [{ kind: 'WhileInputActive', tag: 'Jump' }],
        ...ability,
      },
    }),
  )
  const runtime = success(gameplay.AbilityRuntime.create(definitions, { Jump: () => {} }))
  const owner = success(runtime.createSystem([]))
  success(owner.grant('Jump'))
  const inputs: string[] = []
  success(
    owner.events.subscribe('Event.Input', (e) => {
      inputs.push(e.tag)
    }),
  )
  const Jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
  const Sprint = input.action('Sprint', { type: 'boolean', aggregate: 'any' })
  const Pad = input.action('Pad', { type: 'boolean', aggregate: 'any' })
  const plan = ok(
    input.compile(
      input.define({
        actions: [Jump, Sprint, Pad],
        contexts: [
          input.context('Character', {
            mappings: [
              input.bind('key', device.keyboard('Space'), Jump, pattern.pressed()),
              input.bind('pad', device.gamepad('South'), separate ? Pad : Jump, pattern.pressed()),
              input.bind('shift', device.keyboard('ShiftLeft'), Sprint, pattern.hold({ ms: 200 })),
            ],
          }),
        ],
      }),
    ),
  )
  const session = ok(input.open(plan, options))
  const host = success(gameplay.bindInput(owner, session, { Jump: 'Jump', Sprint: 'Jump', Pad: 'Jump' }))
  const active = () => owner.snapshot().activations.filter((a) => a.active).length
  const advance = (atUs: number) => {
    ok(session.advance(atUs))
    return success(host.drain())
  }
  function submit(sourceId: string, channel: string, value: boolean, atUs: number, sequence = 1) {
    ok(session.submit({ sourceId, sourceEpoch: 1, sequence, atUs, channel, value }))
  }
  return { session, owner, inputs, host, active, advance, submit }
}

test('I01 · three origins reach the same ability once with their own mapping and source', () => {
  for (const [sourceId, channel, mapping] of [
    ['Keyboard', 'keyboard.Space', 'Character.key'],
    ['Pad', 'gamepad.South', 'Character.pad'],
    ['Virtual', 'keyboard.Space', 'Character.key'],
  ]) {
    const { session, host, advance, submit, active } = fixture()
    if (sourceId === 'Virtual') {
      const timeline = device.timeline(
        { catalog: device.catalog, sourceId, sourceEpoch: 1, emit: (e) => ok(session.submit(e)) },
        [
          { channel, atUs: 1000, value: true },
          { channel, atUs: 3000, value: false },
        ],
      )
      assert.equal(ok(timeline.advance(3000)), 2)
    } else {
      submit(sourceId, channel, true, 1000)
      submit(sourceId, channel, false, 3000, 2)
    }
    const responses = advance(10000)
    assert.deepEqual(
      responses.flatMap((r) => r.outcomes.map((o) => o.kind)),
      ['Activated', 'Ended'],
    )
    const events = ok(session.read())
    assert.deepEqual(
      events.map((e) => [e.actionId, e.phase, e.atUs]),
      [
        ['Jump', 'started', 1000],
        ['Jump', 'triggered', 1000],
        ['Jump', 'completed', 3000],
      ],
    )
    assert.deepEqual(events[1].causes, [{ sourceId, sourceEpoch: 1, sequence: 1, channel, mapping }])
    assert.equal(active(), 0)
    host.close()
    session.close()
  }
})

test('I05 · GAS only receives a completed hold at the release boundary, never its pending press', () => {
  for (const [when, revoked] of [
    [199000, false],
    [200000, false],
    [200000, true],
  ] as const) {
    const { advance, submit, session, host, inputs } = fixture()
    submit('keys', 'keyboard.ShiftLeft', true, 0)
    assert.deepEqual(advance(150000), [])
    submit('keys', 'keyboard.ShiftLeft', false, when, 2)
    if (revoked) ok(session.revoke('keys', when))
    const responses = advance(when)
    if (when === 199000 || revoked) {
      assert.deepEqual(responses, [])
      assert.deepEqual(inputs, [])
    } else {
      assert.deepEqual(
        responses.map((r) => [r.sequence, r.transition, r.outcomes.map((n) => n.kind)]),
        [
          [2, 'Pressed', ['Activated']],
          [3, 'Released', ['Ended']],
        ],
      )
      assert.deepEqual(inputs, ['Event.Input.Started', 'Event.Input.Released'])
    }
    assert.deepEqual(success(host.drain()), [])
    host.close()
  }
})

test('I10 · a single host merges contributions and action aliases until the last release', () => {
  for (const separate of [false, true])
    for (const reverse of [false, true])
      for (const cancel of [false, true]) {
        const { session, owner, active, host, advance, submit, inputs } = fixture({}, {}, separate)
        assert.equal(
          gameplay.bindInput(owner, session, { Other: 'Jump' }).failures[0]?.code,
          'InputTagInUse',
        )
        const [first, last] = reverse
          ? ['gamepad.South', 'keyboard.Space']
          : ['keyboard.Space', 'gamepad.South']
        submit('first', first, true, 1)
        assert.equal(advance(1)[0]?.transition, 'Pressed')
        submit('second', last, true, 2)
        assert.deepEqual(advance(2), [])
        ok(session.disconnect('first', 1, 3))
        assert.deepEqual(advance(3), [])
        assert.equal(active(), 1)
        if (cancel) ok(session.disconnect('second', 1, 4))
        else submit('second', last, false, 4, 2)
        const end = advance(4)
        assert.equal(end.length, 1)
        assert.equal(end[0].transition, cancel ? 'Cancelled' : 'Released')
        assert.equal(active(), 0)
        assert.deepEqual(inputs, [
          'Event.Input.Started',
          cancel ? 'Event.Input.Cancelled' : 'Event.Input.Released',
        ])
        host.close()
        host.close()
        assert.equal(host.drain().status, 'Rejected')
        success(gameplay.bindInput(owner, session, { Jump: 'Jump' })).close()
      }
})

test('I10 · a final idle state cannot conceal ending the ability on the first detach', () => {
  const { session, advance, submit, active, host } = fixture()
  const frames = []
  for (const t of [1000, 2000, 3000, 4000]) {
    if (t === 1000) submit('keys', 'keyboard.Space', true, t)
    if (t === 2000) submit('pad', 'gamepad.South', true, t)
    if (t === 3000) ok(session.disconnect('keys', 1, t))
    if (t === 4000) submit('pad', 'gamepad.South', false, t, 2)
    const responses = advance(t)
    frames.push([
      session.state('Jump')?.contributors.length,
      active(),
      responses.map((r) => r.transition),
    ])
  }
  const expected = [
    [1, 1, ['Pressed']],
    [2, 1, []],
    [1, 1, []],
    [0, 0, ['Released']],
  ]
  assert.deepEqual(frames, expected)
  const early = [frames[0], frames[1], [1, 0, ['Released']], [0, 0, []]]
  assert.throws(() => assert.deepEqual(early, expected), assert.AssertionError)
  host.close()
})

test('I12 · authorized AI reaches the ability and still faces the actual Grounded requirement', () => {
  const { session, advance, inputs, active } = fixture(
    { requirements: { op: 'All', tags: ['Grounded'] } },
    { authorize: (request) => request.sourceId === 'AI' },
  )
  const req = { sourceId: 'AI', sourceEpoch: 1, sequence: 1, actionId: 'Jump', atUs: 1, value: true }
  assert.equal(session.inject({ ...req, sourceId: 'Other' }).ok, false)
  ok(session.inject(req))
  ok(session.inject({ ...req, sequence: 2, atUs: 3, value: false }))
  const [pressed, released] = advance(3)
  assert.equal(pressed.sequence, 2)
  assert.equal(pressed.outcomes[0].kind, 'AbilityTriggerRejected')
  assert.deepEqual(pressed.outcomes[0].failures, ['OwnerRequirements'])
  assert.equal(released.transition, 'Released')
  assert.deepEqual(inputs, ['Event.Input.Started', 'Event.Input.Released'])
  assert.equal(active(), 0)
})

test('GAS cancellation refusal and lost input cursors cannot be mistaken for normal completion', () => {
  const rejected = fixture({ canCancel: false })
  rejected.submit('keys', 'keyboard.Space', true, 1)
  rejected.advance(1)
  ok(rejected.session.disconnect('keys', 1, 2))
  const [end] = rejected.advance(2)
  assert.equal(end.outcomes[0].kind, 'AbilityCancellationRejected')
  assert.deepEqual(end.outcomes[0].failures, ['NotCancelable'])
  assert.equal(rejected.active(), 1)
  rejected.host.close()
  const slow = fixture({}, { retention: 2 }, true)
  slow.submit('keys', 'keyboard.Space', true, 1)
  slow.advance(1)
  slow.submit('pad', 'gamepad.South', true, 2)
  slow.submit('pad', 'gamepad.South', false, 3, 2)
  ok(slow.session.advance(3))
  assert.equal(slow.host.drain().failures[0]?.code, 'input.cursorGap')
  assert.equal(slow.active(), 0)
  assert.deepEqual(slow.inputs, ['Event.Input.Started', 'Event.Input.Cancelled'])
})

test('I05 · a hold can activate GAS on a deadline without another sample', () => {
  const { submit, advance, active, inputs, host } = fixture()
  submit('keys', 'keyboard.ShiftLeft', true, 0)
  assert.deepEqual(advance(150000), [])
  assert.deepEqual(
    advance(250000).map((r) => [r.transition, r.atUs]),
    [['Pressed', 200000]],
  )
  assert.equal(active(), 1)
  assert.deepEqual(advance(300000), [])
  assert.deepEqual(inputs, ['Event.Input.Started'])
  host.close()
  assert.equal(active(), 0)
})

test('I10 · simultaneous removal cancels once and an old release cannot affect a new generation', () => {
  const { submit, advance, session, active, host } = fixture()
  submit('keys', 'keyboard.Space', true, 1)
  submit('pad', 'gamepad.South', true, 2)
  assert.deepEqual(
    advance(2).map((e) => e.transition),
    ['Pressed'],
  )
  ok(session.disconnect('keys', 1, 3))
  ok(session.disconnect('pad', 1, 3))
  assert.deepEqual(
    advance(3).map((e) => e.transition),
    ['Cancelled'],
  )
  const reconnect = {
    sourceId: 'keys',
    channel: 'keyboard.Space',
    atUs: 4,
    sourceEpoch: 2,
    sequence: 1,
    value: true,
  }
  ok(session.submit({ ...reconnect, initial: true }))
  assert.deepEqual(advance(4), [])
  assert.equal(active(), 0)
  ok(session.submit({ ...reconnect, atUs: 5, sequence: 2, value: false }))
  ok(session.submit({ ...reconnect, atUs: 6, sequence: 3 }))
  assert.deepEqual(
    advance(6).map((e) => e.transition),
    ['Pressed'],
  )
  const stale = session.submit({ ...reconnect, atUs: 7, sourceEpoch: 1, sequence: 2, value: false })
  assert.equal(stale.ok ? null : stale.error.code, 'input.generation')
  assert.deepEqual(advance(7), [])
  assert.equal(active(), 1)
  host.close()
})

test('I12 · scope mismatch and revocation before dispatch never call the ability host', () => {
  const { session, advance, inputs, host } = fixture({}, { authorize: () => true })
  const request = { sourceId: 'AI', sourceEpoch: 1, sequence: 1, actionId: 'Jump', atUs: 3, value: true }
  for (const scope of [{ scope: 'Other' }, { player: 'Other' }]) {
    const result = session.inject({ ...request, ...scope })
    assert.equal(result.ok ? null : result.error.code, 'input.scope')
  }
  ok(session.inject(request))
  ok(session.revoke('AI', 2))
  assert.deepEqual(advance(3), [])
  assert.deepEqual(inputs, [])
  host.close()
})

test('I16 · semantic playback drains once through a fresh owner and checks host authority', () => {
  const a = fixture({}, { record: true })
  a.submit('Keyboard', 'keyboard.ShiftLeft', true, 0)
  a.submit('Keyboard', 'keyboard.ShiftLeft', false, 250000, 2)
  const original = a.advance(250000)
  const b = fixture()
  b.host.close()
  let permitted = false
  const cursor = ok(
    input.playback(a.session.plan, a.session.recording(), {
      authorizeReplay: (e) => permitted && e.actionId === 'Sprint',
    }),
  )
  assert.equal(cursor.read().ok, false)
  permitted = true
  const subscription = success(gameplay.bindInput(b.owner, cursor, { Sprint: 'Jump' }))
  const replayed = success(subscription.drain())
  for (const r of [original, replayed])
    assert.deepEqual(
      r.map((x) => x.transition),
      ['Pressed', 'Released'],
    )
  assert.deepEqual(
    replayed.map((r) => r.outcomes.map((v) => v.kind)),
    original.map((r) => r.outcomes.map((v) => v.kind)),
  )
  assert.deepEqual(success(subscription.drain()), [])
  subscription.close()
})

test('I12 · an expired grant cancels the granted ability once without a physical release', () => {
  let allowed = true
  const { session, advance, active, host } = fixture({}, { authorize: () => allowed })
  ok(
    session.inject({
      actionId: 'Jump',
      sourceId: 'Bot',
      sourceEpoch: 1,
      sequence: 1,
      value: true,
      atUs: 0,
    }),
  )
  assert.equal(advance(0)[0]?.transition, 'Pressed')
  assert.equal(active(), 1)
  allowed = false
  const result = advance(2)
  assert.deepEqual(
    result.map((r) => r.transition),
    ['Cancelled'],
  )
  assert.equal(result[0]?.outcomes[0]?.kind, 'Ended')
  assert.equal(active(), 0)
  assert.deepEqual(advance(3), [])
  host.close()
})
