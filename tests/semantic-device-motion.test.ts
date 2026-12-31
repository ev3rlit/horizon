import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as device from 'everlight-engine/device'
import * as feedback from 'everlight-engine/feedback'

const contact = (
  id: number,
  phase: device.Contact['phase'],
  x: number,
  y: number,
  atUs: number,
  epoch = 1,
): device.Contact => ({ kind: 'touch', id, phase, epoch, position: [x, y], atUs })
test('I21 ordered pinch and rotation, zero baseline, snapshot and lifetime isolation', () => {
  const g = device.gestures()
  assert.deepEqual(g.push(contact(7, 'start', 0, 0, 0)), [])
  assert.deepEqual(
    g.push(contact(1, 'start', 2, 0, 0)).map((e) => [e.kind, e.value]),
    [
      ['pinch', 1],
      ['rotation', 0],
    ],
  )
  const snap = device.gestures({}, JSON.parse(JSON.stringify(g.snapshot())))
  for (const run of [g, snap]) {
    const [pinch, angle] = run.push(contact(1, 'move', 0, 4, 10000))
    assert.equal(pinch.value, 2)
    assert.equal(angle.value, Math.PI / 2)
    assert.deepEqual(pinch.contacts, [
      { id: 7, epoch: 1 },
      { id: 1, epoch: 1 },
    ])
    assert.deepEqual(
      run.push(contact(7, 'cancel', 0, 0, 20000)).map((e) => e.phase),
      ['cancel', 'cancel'],
    )
    assert.deepEqual(run.push(contact(7, 'start', 0, 0, 21000, 2)), [])
    assert.deepEqual(run.push(contact(7, 'end', 0, 0, 22000, 1)), [])
    assert.equal(run.snapshot().tracks.length, 2)
  }
  const zero = device.gestures()
  zero.push(contact(1, 'start', 0, 0, 0))
  assert.deepEqual(zero.push(contact(2, 'start', 0, 0, 0)), [])
  assert.deepEqual(
    zero.push(contact(2, 'move', 0, 1, 1)).map((e) => e.value),
    [1, 0],
  )
  assert.deepEqual(
    zero.push(contact(2, 'move', 1, 0, 2)).map((e) => e.value),
    [1, -Math.PI / 2],
  )
})

test('I21 drag captures at distance 5, swipe includes the right boundary unless already captured', () => {
  for (const [duration, count] of [
    [100000, 1],
    [100001, 0],
  ]) {
    const g = device.gestures({ swipe: { distance: 30, withinUs: 100000 } })
    g.push(contact(1, 'start', 0, 0, 0))
    const events = g.push(contact(1, 'end', 30, 0, duration))
    assert.equal(events.length, count)
    if (count) assert.deepEqual(events[0].value, [30, 0])
  }
  const drag = device.gestures({ dragDistance: 5, swipe: { distance: 30, withinUs: 100000 } })
  drag.push(contact(1, 'start', 0, 0, 0))
  assert.deepEqual(
    drag.push(contact(1, 'move', 3, 4, 10000)).map((e) => [e.kind, e.phase]),
    [['drag', 'start']],
  )
  assert.deepEqual(
    drag.push(contact(1, 'end', 30, 0, 100000)).map((e) => [e.kind, e.phase]),
    [['drag', 'end']],
  )
  assert.equal(drag.snapshot().tracks.length, 0)
})

test('I22 tracking loss and origin replacement cancel the old pose without fabricating motion', () => {
  const events: device.Sample[] = [],
    ends: unknown[] = []
  const track = device.tracking({
    sourceId: 'hand',
    sourceEpoch: 1,
    emit: (e) => events.push(e),
    disconnect: (...e) => ends.push(e),
  })
  const transform = { position: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }
  assert.ok(track.frame(1000, 'stage', { transform }).ok)
  assert.ok(track.frame(2000, 'stage', null).ok)
  assert.ok(track.frame(3000, 'local', null).ok)
  assert.equal(events.length, 3)
  assert.ok(track.frame(4000, 'local', { transform }).ok)
  assert.ok(track.frame(5000, 'next', { transform }).ok)
  assert.deepEqual(ends, [
    ['hand', 1, 2000],
    ['hand', 2, 5000],
  ])
  assert.deepEqual(
    events.filter((e) => e.channel === 'xr.Pose').map((e) => [e.sourceEpoch, e.atUs]),
    [
      [1, 1000],
      [2, 4000],
      [3, 5000],
    ],
  )
  assert.ok(!track.pose(6000, 'next', { position: [1, 2, 3], rotation: [0, 0, 0, 0] }).ok)
  assert.equal(ends.length, 3)
})

const effect = (id: string, startUs: number, intensity: number): feedback.Effect => ({
  id,
  startUs,
  durationUs: 10000,
  intensity,
  sourceEpoch: 1,
})
const options = {
  sourceEpoch: 1,
  channel: device.haptic('Vibration'),
  authorize: (id: string) => id !== 'blocked',
}
test('I22 haptic mixing, cancellation, permission and disconnect issue a single stop', () => {
  const raw: number[] = []
  const output = feedback.output({
    ...options,
    actuator: { write: (v) => raw.push(v), stop: () => raw.push(0) },
  })
  assert.ok(!feedback.play(output, effect('blocked', 0, 1)).ok)
  assert.ok(!feedback.play(output, { ...effect('old', 0, 1), sourceEpoch: 2 }).ok)
  assert.ok(feedback.play(output, effect('normal', 1000, 0.4)).ok)
  assert.ok(feedback.play(output, effect('strong', 2000, 0.7)).ok)
  assert.ok(output.advance(3000).ok)
  assert.ok(feedback.stop(output, 'strong').ok)
  assert.ok(output.advance(4000).ok)
  output.close()
  output.close()
  assert.deepEqual(raw, [0.4, 0.7, 0.4, 0])
  assert.ok(!feedback.play(output, effect('late', 5000, 1)).ok)
})

test('I22 deadline, changing approval, unsupported and failed actuator are independent results', async () => {
  const values: number[] = []
  let allowed = true
  const out = feedback.output({
    ...options,
    authorize: () => allowed,
    gain: 2,
    actuator: feedback.pulse({
      pulse: (n, duration) => {
        values.push(n, duration)
        return true
      },
    }),
  })
  assert.ok(feedback.play(out, effect('first', 100, 0.7)).ok)
  assert.ok(out.advance(10100).ok)
  assert.deepEqual(values, [1, 10, 0, 0])
  assert.ok(feedback.play(out, effect('second', 10200, 0.1)).ok)
  out.advance(10200)
  allowed = false
  out.advance(10300)
  assert.deepEqual(values.slice(4), [0.2, 10, 0, 0])
  const absent = feedback.play(feedback.output(options), effect('no', 0, 0.3))
  assert.ok(!absent.ok && absent.error.code === 'feedback.unsupported')
  const failed = feedback.play(
    feedback.output({ ...options, actuator: feedback.mobile(() => false) }),
    effect('mobile', 0, 0.3),
  )
  assert.ok(!failed.ok && failed.error.code === 'feedback.failed')
  const reasons: string[] = []
  const pending = feedback.output({
    ...options,
    onFailure: (e) => reasons.push(e.code),
    actuator: feedback.gamepad({
      playEffect: async () => {
        throw new Error('motor offline')
      },
      reset: () => {},
    }),
  })
  feedback.play(pending, effect('async', 0, 0.5))
  await Promise.resolve()
  assert.deepEqual(reasons, ['feedback.failed'])
})
