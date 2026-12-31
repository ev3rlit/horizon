import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as device from 'everlight-engine/device'
import * as input from 'everlight-engine/input'

test('I13 literal and dynamic inputs use the same catalog, with a separate output direction', () => {
  const key: 'keyboard.KeyW' = device.keyboard(device.Key.W)
  assert.equal(device.keyboard('KeyW'), key)
  assert.deepEqual(device.source(device.catalog, 'keyboard', 'KeyW'), { ok: true, value: key })
  // @ts-expect-error KeyWW has no declared channel
  assert.throws(() => device.keyboard('KeyWW'), /input.channel/)
  const bad = device.source(device.catalog, 'keyboard', 'KeyWW', ['contexts', 0, 'mappings', 1, 'from'])
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'input.channel')
  assert.deepEqual(bad.error.path, ['contexts', 0, 'mappings', 1, 'from'])
  assert.ok(!device.source(device.catalog, 'haptic', 'Vibration').ok)
  assert.equal(device.gamepad(device.GamepadButton.South), 'gamepad.South')
  assert.equal(device.mouse(device.MouseButton.Left), 'mouse.Left')
  assert.ok(device.references(device.catalog).enum.includes(key))
  assert.ok(!device.references(device.catalog).enum.includes(device.haptic('Vibration')))
  assert.ok(device.references(device.catalog, 'output').enum.includes(device.haptic('Vibration')))
  assert.throws(() => device.define('bad.id', { channels: { x: { type: 'boolean' } } }))
  assert.throws(() => device.define('Bad', { channels: { x: { type: 'scalar', neutral: '0' } } }))
  assert.throws(() => device.define('Bad', { channels: { x: { type: 'scalar', rawRange: [0, 1] } } }))
  assert.throws(() => device.combine(device.catalog, device.catalog), /duplicate/)
})

test('I13 structured values preserve optional references and reject malformed data without reading accessors', () => {
  const target = device.define('Aim', {
    channels: {
      target: {
        type: 'struct',
        fields: {
          position: { type: 'vector3' },
          entity: { type: 'reference', optional: true },
          states: { type: 'array', items: { type: 'enum', values: ['locked', 'search'] } },
        },
      },
    },
  })['Aim.target']
  const value = { position: [0, 0, 1], states: ['search'] }
  assert.ok(device.valid(target, value))
  assert.ok(device.valid(target, { ...value, entity: { id: 'Tree', generation: 1 } }))
  for (const invalid of [
    { ...value, position: [0, 1] },
    { ...value, position: [0, 0, NaN] },
    { ...value, extra: true },
    { ...value, entity: { id: 'Tree' } },
    { ...value, states: ['???'] },
  ])
    assert.equal(device.valid(target, invalid), false)
  let reads = 0
  assert.equal(
    device.valid(target, {
      ...value,
      get position() {
        reads++
        return [0, 0, 1]
      },
    }),
    false,
  )
  assert.equal(reads, 0)
  assert.ok(!device.valid({ type: 'vector2' }, new Array(2)))
})

test('I18 external catalog normalizes a wheel at ingress and ends its generation once', () => {
  const wheel = device.define('RacingWheel', {
    version: 2,
    channels: {
      steering: { type: 'scalar', rawRange: [-1000, 1000], range: [-1, 1], neutral: 0 },
      throttle: { type: 'scalar', range: [0, 1], neutral: 0 },
      brake: { type: 'scalar', range: [0, 1], neutral: 0 },
      gearUp: { type: 'boolean', neutral: false },
      gearDown: { type: 'boolean', neutral: false },
    },
  })
  const catalog = device.combine(device.catalog, wheel)
  assert.equal(catalog['RacingWheel.steering'].version, 2)
  assert.ok(device.source(catalog, 'RacingWheel', 'steering').ok)
  const events: device.Sample[] = [],
    ends: unknown[] = []
  const stream = device.adapter({
    catalog,
    sourceId: 'wheel',
    sourceEpoch: 2,
    emit: (e) => events.push(e),
    disconnect: (...e) => ends.push(e),
  })
  assert.ok(stream.available('RacingWheel.steering'))
  assert.ok(!stream.submit('RacingWheel.steering', 1001, 0).ok)
  assert.ok(!stream.submit('RacingWheel.steering', '500', 0).ok)
  assert.ok(!stream.submit('haptic.Vibration', 1, 0).ok)
  assert.ok(stream.submit('RacingWheel.steering', 0, 0).ok)
  assert.ok(stream.submit('RacingWheel.steering', 500, 1000).ok)
  assert.ok(!stream.submit('RacingWheel.steering', 0, 500).ok)
  assert.equal(stream.lastActive, 1000)
  stream.close(2000)
  stream.close(3000)
  assert.equal(stream.connected, false)
  assert.ok(!stream.submit('RacingWheel.steering', 0, 4000).ok)
  assert.deepEqual(ends, [['wheel', 2, 2000]])
  assert.deepEqual(
    events.map((e) => [e.sequence, e.atUs, e.value]),
    [
      [1, 0, 0],
      [2, 1000, 0.5],
    ],
  )
})

test('I01 scripted virtual input is stable at 0us, at a repeated boundary and within the same tick', () => {
  const received: device.Sample[] = []
  const stream = device.timeline(
    { catalog: device.catalog, sourceEpoch: 1, sourceId: 'synthetic', emit: (e) => received.push(e) },
    [true, false, true, false].map((value, index) => ({
      channel: device.keyboard('Space'),
      atUs: index < 2 ? 0 : 1000,
      value,
    })),
  )
  for (const [time, count] of [
    [0, 2],
    [0, 0],
    [999, 0],
    [1000, 2],
  ])
    assert.deepEqual(stream.advance(time), { ok: true, value: count })
  assert.deepEqual(
    received.map((e) => e.sequence),
    [1, 2, 3, 4],
  )
})

test('I18 public RacingWheel connection drives, cancels, and replays normalized values exactly once', () => {
  const wheel = device.define('RacingWheel', {
    channels: { steering: { type: 'scalar', range: [-1, 1], rawRange: [-1000, 1000], neutral: 0 } },
  })
  const steer = input.action('Steer', { type: 'scalar', aggregate: 'latest' })
  const controls = input.define({
    actions: [steer],
    contexts: [
      input.context('Driving', { mappings: [input.bind('steering', 'RacingWheel.steering', steer)] }),
    ],
  })
  const plan = input.compile(controls, device.combine(device.catalog, wheel))
  assert.ok(plan.ok)
  const live = input.open(plan.value, { record: true })
  assert.ok(live.ok)
  const s = live.value
  try {
    const external = device.adapter({
      catalog: wheel,
      sourceId: 'wheel',
      sourceEpoch: 1,
      emit: (e) => assert.ok(s.submit(e).ok),
      disconnect: (...args) => assert.ok(s.disconnect(...args).ok),
    })
    assert.ok(external.submit('RacingWheel.steering', 0, 0).ok)
    assert.ok(external.submit('RacingWheel.steering', 500, 1000).ok)
    assert.ok(s.advance(1000).ok)
    assert.equal(s.state('Steer')?.value, 0.5)
    external.close(2000)
    assert.ok(s.advance(2000).ok)
    assert.equal(s.state('Steer')?.value, 0)
    const record = s.recording()
    assert.deepEqual(
      record.events.map((e) => e.phase),
      ['started', 'triggered', 'canceled'],
    )
    assert.deepEqual(input.replay(plan.value, JSON.parse(JSON.stringify(record))), {
      ok: true,
      value: record.events,
    })
  } finally {
    s.close()
  }
})
