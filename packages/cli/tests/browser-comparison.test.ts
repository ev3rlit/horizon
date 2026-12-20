import assert from 'node:assert/strict'
import test from 'node:test'

const { assertWorkerResponse } = (await import(new URL('./browser-sdk.mjs', import.meta.url).href)) as {
  assertWorkerResponse: (actual: unknown, expected: unknown) => void
}

const pose = () => ({ rotation: [0, 0, 0, 1], position: [0, 0, 0] })
test('the timeline comparison is limited to the tip quaternion and leaves both input frames untouched', () => {
  const expected = {
    requestId: 'leg-timeline',
    ok: true,
    value: { frames: [{ tip: pose(), contact: { clearance: 0 } }, { tip: pose() }] },
  }
  const actual = structuredClone(expected)
  actual.value.frames[1].tip.rotation[2] = Number.EPSILON / 2
  const saved = structuredClone(actual)
  assertWorkerResponse(actual, expected)
  assert.deepEqual(actual, saved)
  assert.equal(expected.value.frames[1].tip.rotation[2], 0)
  actual.value.frames[0].tip.position[0] = Number.EPSILON / 2
  assert.throws(() => assertWorkerResponse(actual, expected))
  actual.value.frames[0].tip.position[0] = 0
  actual.value.frames[0].contact!.clearance = Number.EPSILON / 2
  assert.throws(() => assertWorkerResponse(actual, expected))
  actual.value.frames[0].contact!.clearance = 0
  for (const value of [NaN, Infinity, 2 * Number.EPSILON]) {
    actual.value.frames[1].tip.rotation[2] = value
    assert.throws(() => assertWorkerResponse(actual, expected))
  }
})
test('only measured leg joints are allowed a rounding difference for the projected pose', () => {
  const expected = {
    requestId: 'leg-contact',
    ok: true,
    value: { pose: { joints: { Hip: pose(), Knee: pose(), Ankle: pose(), Sole: pose() } } },
  }
  const actual = structuredClone(expected)
  const { joints } = actual.value.pose
  for (const joint of [joints.Knee, joints.Ankle, joints.Sole]) joint.rotation[0] = Number.EPSILON / 2
  assertWorkerResponse(actual, expected)
  joints.Hip.rotation[0] = Number.EPSILON / 2
  assert.throws(() => assertWorkerResponse(actual, expected))
  joints.Hip.rotation[0] = 0
  assert.throws(() =>
    assertWorkerResponse({ ...actual, requestId: 'other' }, { ...expected, requestId: 'other' }),
  )
  joints.Knee.rotation.pop()
  assert.throws(() => assertWorkerResponse(actual, expected))
})
test('the existing two-joint grip comparison still rejects larger changes', () => {
  const expected = {
    requestId: 'grip-preview',
    ok: true,
    value: { posture: { pose: { joints: { Elbow: pose(), Wrist: pose() } } } },
  }
  const actual = structuredClone(expected)
  const { Wrist } = actual.value.posture.pose.joints
  Wrist.rotation[0] = 2 * Number.EPSILON
  assertWorkerResponse(actual, expected)
  Wrist.rotation[0] = 3 * Number.EPSILON
  assert.throws(() => assertWorkerResponse(actual, expected))
})
