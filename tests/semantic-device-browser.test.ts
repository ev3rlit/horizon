import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as device from 'everlight-engine/device'

function dispatch(target: EventTarget, type: string, props: Record<string, unknown> = {}) {
  target.dispatchEvent(Object.assign(new Event(type), props))
}
test('I09/I20 ownership crosses focus, composition blocks new presses and blur advances the connection', () => {
  const target = new EventTarget()
  const events: device.Sample[] = [],
    dropped: unknown[] = []
  let enabled = true,
    atUs = 0
  const options = {
    target,
    emit: (e: device.Sample) => events.push(e),
    disconnect: (...args: unknown[]) => dropped.push(args),
    filter: () => enabled,
    clock: () => ++atUs,
    gamepad: false,
  }
  const collector = device.browser(options)
  assert.throws(() => device.browser(options), /device.occupied/)
  const key = { code: 'KeyW', key: 'z' }
  dispatch(target, 'keydown', key)
  enabled = false
  dispatch(target, 'keyup', key)
  enabled = true
  dispatch(target, 'compositionstart')
  dispatch(target, 'keydown', { code: 'Space', key: ' ' })
  dispatch(target, 'keydown', { code: 'Enter', key: 'Enter' })
  dispatch(target, 'compositionend')
  dispatch(target, 'keydown', { code: 'Space', key: ' ', isComposing: true })
  dispatch(target, 'keydown', key)
  dispatch(target, 'blur')
  dispatch(target, 'keydown', { ...key, repeat: true })
  dispatch(target, 'keydown', key)
  collector.close()
  collector.close()
  dispatch(target, 'keyup', key)
  assert.deepEqual(
    events.map((e) => [e.channel, e.sourceEpoch, e.sequence, e.value]),
    [
      ['keyboard.KeyW', 1, 1, true],
      ['keyboard.KeyW', 1, 2, false],
      ['keyboard.KeyW', 1, 3, true],
      ['keyboard.KeyW', 2, 1, true],
    ],
  )
  assert.deepEqual(dropped, [
    ['keyboard', 1, 4],
    ['keyboard', 2, 6],
  ])
  const logical = device.browser({ ...options, logical: true })
  dispatch(target, 'keydown', key)
  dispatch(target, 'keyup', { ...key, key: 'Z' })
  logical.close()
  assert.deepEqual(
    events.slice(-2).map((e) => [e.channel, e.value]),
    [
      ['logical.Down', 'z'],
      ['logical.Up', 'z'],
    ],
  )
  assert.ok(device.catalog['logical.Down'].sensitive)
})

test('I01/I10 poll all standard pads, ignore startup holds, reject nonstandard mappings and reset on slot reuse', () => {
  const events: device.Sample[] = [],
    dropped: unknown[] = []
  const collector = device.browser({
    target: new EventTarget(),
    keyboard: false,
    clock: () => 8000,
    emit: (e) => events.push(e),
    disconnect: (...e) => dropped.push(e),
  })
  function pad(index: number, pressed: boolean, mapping = 'standard') {
    return {
      connected: true,
      index,
      mapping,
      id: 'Test',
      buttons: [{ pressed, value: Number(pressed) }],
      axes: [0, 0],
    }
  }
  collector.poll(0, [pad(0, true), pad(1, false), pad(2, false, '')])
  collector.poll(1000, [pad(0, true), pad(1, true), pad(2, true, '')])
  collector.poll(2000, [pad(0, false), pad(1, true)])
  collector.poll(3000, [pad(0, true)])
  collector.poll(4000, [pad(0, false), pad(1, true)])
  collector.poll(5000, [pad(0, false), pad(1, false)])
  collector.poll(6000, [pad(0, false), pad(1, true)])
  assert.deepEqual(
    events.map((e) => [e.sourceId, e.sourceEpoch, e.channel, e.value]),
    [
      ['gamepad1', 1, 'gamepad.South', true],
      ['gamepad0', 1, 'gamepad.South', true],
      ['gamepad0', 1, 'gamepad.South', false],
      ['gamepad1', 2, 'gamepad.South', true],
    ],
  )
  assert.deepEqual(dropped, [['gamepad1', 1, 3000]])
  collector.close()
  assert.equal(dropped.length, 3)
})

test('I21 pointer paths have independent lifetimes and never synthesize a second mouse activation', () => {
  const target = new EventTarget(),
    events: device.Sample[] = [],
    contacts: device.Contact[] = []
  let now = 0
  const collector = device.browser({
    target,
    pointer: true,
    keyboard: false,
    gamepad: false,
    clock: () => ++now,
    emit: (e) => events.push(e),
    contact: (e) => contacts.push(e),
  })
  const p = {
    pointerId: 7,
    pointerType: 'pen',
    clientX: 1,
    clientY: 2,
    pressure: 0.4,
    tiltX: 10,
    tiltY: 20,
    button: 0,
  }
  dispatch(target, 'pointerdown', p)
  dispatch(target, 'mousedown', p)
  dispatch(target, 'pointerup', p)
  dispatch(target, 'click', p)
  dispatch(target, 'pointerdown', p)
  dispatch(target, 'pointercancel', p)
  dispatch(target, 'pointerup', p)
  collector.close()
  assert.deepEqual(
    contacts.map((e) => [e.phase, e.epoch, e.position]),
    [
      ['start', 1, [1, -2]],
      ['end', 1, [1, -2]],
      ['start', 2, [1, -2]],
      ['cancel', 2, [1, -2]],
    ],
  )
  assert.equal(events.filter((e) => e.channel === 'mouse.Left').length, 0)
  assert.deepEqual(
    events.filter((e) => e.channel === 'pointer.Contact').map((e) => e.value),
    [true, false, true],
  )
})

test('I22 null orientation closes its source, a new reference starts with a fresh epoch', () => {
  const target = new EventTarget(),
    events: device.Sample[] = [],
    ends: unknown[] = []
  let now = 0
  const collector = device.browser({
    target,
    sensor: true,
    keyboard: false,
    gamepad: false,
    clock: () => ++now,
    emit: (e) => events.push(e),
    disconnect: (...e) => ends.push(e),
  })
  dispatch(target, 'deviceorientation', { alpha: 1, beta: 2, gamma: 3 })
  dispatch(target, 'deviceorientation', { alpha: null, beta: 2, gamma: 3 })
  dispatch(target, 'deviceorientation', { alpha: 4, beta: 5, gamma: 6 })
  assert.deepEqual(ends, [['orientation', 1, 2]])
  assert.deepEqual(
    events.map((e) => [e.sourceEpoch, e.value]),
    [
      [1, [1, 2, 3]],
      [2, [4, 5, 6]],
    ],
  )
  collector.close()
})
