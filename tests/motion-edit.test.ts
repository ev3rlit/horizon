import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capture } from '@everlight/motion-capture'
import { keyframe, take, animation } from '@everlight/motion-authoring'
import { transform } from 'everlight-engine/spatial'
import { curve } from 'everlight-engine/curves'
import { clip } from '@everlight/motion'

const basis = { axis: transform.identity(), metersPerUnit: 0.01 }
const calibration = capture.calibrate(basis, 'sensor:1', 0)
const packet = (sequence: number, at: number, x: number) => ({
  sequence,
  sourceTime: at,
  received: at,
  channels: { tip: { value: [x, 0, 0] as const, confidence: 0.8 } },
})
test('capture keeps source packets, rejects conflicting duplicates, calibrates units and limits interpolation', () => {
  assert.throws(() => capture.calibrate({ ...basis, axis: [] }, 'v1', 0))
  for (const end of [20000, 30000]) {
    const session = capture.open(calibration)
    assert.equal(session.ingest(packet(0, 0, 0)), true)
    assert.equal(session.ingest(packet(0, 0, 0)), false)
    assert.throws(() => session.ingest(packet(0, 0, 1)))
    capture.ingest(session, packet(1, end, 200))
    const raw = capture.align(session, end, end)
    assert.equal(raw.frames[1].source!.channels.tip.value[0], 200)
    assert.equal(raw.frames[1].channels.tip.value[0], 2)
    const filled = capture.fillGaps(raw, 20000, 'linear', [10000])
    assert.equal(raw.frames.length, 2)
    if (end === 20000) {
      assert.equal(filled.frames[1].channels.tip.synthetic, true)
      assert.deepEqual(filled.frames[1].channels.tip.value, [1, 0, 0])
      assert.equal(capture.solveMarkers(filled, { tip: [0, 0, 0] })[1].residual, 0)
    } else assert.equal(filled.frames[1].channels.tip, undefined)
  }
})
const track = curve.keyframes(
  [
    { x: 0, y: 0 },
    { x: 0.5, y: 0.5 },
    { x: 1, y: 1 },
  ],
  's',
  'm',
)
const source = clip.define(1, { foot: track }, [{ id: 'step', at: 0.5 }])
test('key edits preserve order, units, Hermite tangents and protected samples', () => {
  const short = keyframe.reduce(0, track)
  assert.equal(short.removed, 1)
  assert.equal(short.maximum, 0)
  assert.deepEqual(keyframe.insert(short.value, 0.5, 0.5), track)
  assert.deepEqual(keyframe.remove(1, track), short.value)
  assert.throws(() => keyframe.remove(0, curve.constant(1)))
  assert.throws(() => keyframe.insert(track, 0.5, 0))
  assert.throws(() => keyframe.move(1, 1.5, track))
  assert.throws(() => keyframe.snap(1, track))
  assert.equal(keyframe.scale([1], 0, 2, track).unit, 'm')
  assert.equal(keyframe.tangent(1, 2, 3, curve.hermite(track.keys)).keys[1].inSlope, 2)
  assert.throws(() => keyframe.reduce(1, keyframe.scale([1], 0, 2, track), [0.5]))
})
test('revision undo, exact marker protection, no preview effects, missing clock samples and inverse drive residual', () => {
  const original = take.revision(source)
  const cleaned = animation.clean(['reduce'], [], original)
  assert.deepEqual(cleaned.value.value.markers, source.markers)
  assert.equal(cleaned.value.value.channels.foot.keys.length, 2)
  assert.equal(take.undo(cleaned.value), original)
  assert.equal(take.layer({ foot: 0.5 }, source, original).revision, 1)
  assert.equal(take.trim([0.25, 0.75], original).value.markers[0].at, 0.25)
  assert.equal(animation.bake(source, [0, 1], 4).value.channels.foot.keys.length, 5)
  assert.deepEqual(
    animation.preview(source, [1, 0.25, 0.5]).map((x) => x.events),
    [[], [], []],
  )
  const bad = take.revision(clip.define(1, { foot: keyframe.scale([1], 0, 2, track) }, source.markers))
  assert.throws(() => animation.clean(['reduce'], [], bad, 1), /contactLoss/)
  assert.deepEqual(
    animation.record([{ at: 0, committed: false, channels: { foot: 0 } }], [0, 1], [0, 1]).missing,
    [0, 1],
  )
  assert.throws(() => animation.capture({ granted: false, clock: [], frames: [] }, calibration))
  const fit = take.fitControls([{ at: 0, channels: { x: 5, y: 3 } }], {
    x: { control: 'arm', gain: 2, offset: 1 },
    y: { control: 'arm', gain: 1, offset: 1 },
  })
  assert.equal(fit[0].controls.arm, 2)
  assert.equal(fit[0].residual, 0)
})
