import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../packages/engine/src/authoring'
import {
  channel,
  clip,
  compileTrack,
  blendAt,
  blendTree,
  compileBlendTree,
  keyframe,
  track,
  loop,
  pingPong,
  smoothStep,
  hold,
} from '../packages/engine/src/animation'
import { seconds, type Result } from '../packages/engine/src/composition'
import { readProfile } from '../packages/engine/src/animation/profile'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { convert, quantity } from '../packages/engine/src/units'
import { reviewSource } from '../works/review'

const engine = reviewer(),
  tools = languageTools()
const ramp = track(
  'm',
  keyframe(seconds(0), quantity('m', 0), smoothStep()),
  keyframe(seconds(0.5), convert(quantity('cm', 400), 'm'), hold()),
  keyframe(seconds(1), quantity('m', 1)),
)
const moving = pingPong(ramp)
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

for (const format of ['json', 'yaml'] as const) {
  const document = (data: unknown) => ({
    name: '승강대.track.' + format,
    format,
    text: take(declarationWriter(format)(data)),
  })
  test(
    format +
      ' · inspecting a track returns evaluated columns only during preview and folds the cursor once',
    () => {
      const file = document(moving)
      const valid = engine.validate(file)
      if (!valid.ok) assert.fail(JSON.stringify(valid.error))
      assert.deepEqual(valid.track, {
        duration: 1,
        unit: 'm',
        mode: 'pingPong',
        keys: 3,
        bounds: { unit: 'm', min: 0, max: 4 },
      })
      assert.deepEqual(tools.diagnostics(file), [])
      const result = reviewSource({ ...file, through: 1.875 })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      assert.equal(result.time, 1.875)
      assert.equal(result.kind, 'track')
      assert.equal(result.track?.preview?.position, 0.125)
      assert.equal(result.track?.preview?.value, 0.625)
      assert.deepEqual(result.track?.preview?.ticks, [0, 500000, 1000000])
      assert.deepEqual(result.track?.preview?.values, [0, 4, 1])
      assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
      assert.equal(result.outputs, 0)
      const suggest = (token: string) =>
        take(tools.complete(file, file.text.indexOf('"' + token + '"') + 1))
          .map((o) => o.label)
          .sort()
      assert.deepEqual(suggest('pingPong'), ['loop', 'once', 'pingPong'])
      assert.deepEqual(suggest('smoothStep'), ['hold', 'linear', 'smoothStep'])
      assert.ok(suggest('cm').includes('m'))
    },
  )
  test(
    format +
      ' · language tools and Studio identify the exact offending time and measurement within a key',
    () => {
      for (const [data, code, path] of [
        [track(ramp, keyframe(seconds(0.7), quantity('m', 2))), 'animation.order', ['keys', 3, 'at']],
        [
          track(
            'm',
            keyframe(seconds(0), quantity('m', 0)),
            keyframe(seconds(0.0000001), quantity('m', 1)),
          ),
          'animation.precision',
          ['keys', 1, 'at'],
        ],
        [{ ...ramp, unit: 's' }, 'unit.mismatch', ['keys', 0, 'value']],
      ] as const) {
        const file = document(data)
        const invalid = reviewSource(file)
        if (invalid.ok) assert.fail(code)
        assert.equal(invalid.error.code, code)
        assert.deepEqual(invalid.locations, tools.diagnostics(file))
        assert.deepEqual(invalid.locations[0].source, path)
      }
    },
  )
}
test('Preview retains the terminal key even at a looping boundary. Mutating a transported copy cannot affect a live plan', () => {
  const plan = compileTrack(loop(ramp))
  const data = take(plan.preview(1))
  assert.equal(data.position, 0)
  assert.equal(data.value, 0)
  assert.deepEqual(data.values, [0, 4, 1])
  const copy = JSON.parse(JSON.stringify(data))
  copy.values[1] = 77
  assert.equal(take(plan.read(0.5)).value, 4)
  assert.deepEqual(take(plan.preview(1)), data)
  assert.equal(plan.preview(Infinity).ok, false)
})

for (const format of ['json', 'yaml'] as const) {
  const layer = channel('lift', moving)
  const tilt = channel(
    'tilt',
    track('deg', keyframe(seconds(0), quantity('deg', 5)), keyframe(seconds(2), quantity('deg', 25))),
  )
  const file = (value: unknown) => ({
    format,
    name: 'Lift.clip.' + format,
    text: take(declarationWriter(format)(value)),
  })
  test(
    format +
      ' · a clip links without posing. Preview evaluates all named channels at the same game time',
    () => {
      const source = file(clip(layer, tilt))
      const linked = engine.validate(source)
      if (!linked.ok) assert.fail(JSON.stringify(linked.error))
      assert.equal(linked.kind, 'clip')
      assert.equal(linked.clip?.duration, 2)
      assert.ok(!linked.clip?.pose)
      assert.deepEqual(
        linked.clip?.channels.map((c) => c.id),
        ['lift', 'tilt'],
      )
      const result = reviewSource({ ...source, through: 1.875 })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      assert.deepEqual(result.clip?.pose, { lift: quantity('m', 0.625), tilt: quantity('deg', 23.75) })
      assert.equal(result.outputs, 0)
      assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
      assert.deepEqual(
        take(tools.complete(source, source.text.indexOf('pingPong')))
          .map((o) => o.label)
          .sort(),
        ['loop', 'once', 'pingPong'],
      )
      assert.deepEqual(tools.diagnostics(source), [])
    },
  )
  test(
    format + ' · duplicate channels select the later id and nested key errors select the exact time',
    () => {
      const repeated = file(clip(layer, tilt, layer))
      const invalid = file(
        clip(tilt, channel('lift', track(moving, keyframe(seconds(0.1), quantity('m', 3))))),
      )
      for (const [doc, code, path] of [
        [repeated, 'animation.duplicate', ['channels', 2, 'id']],
        [invalid, 'animation.order', ['channels', 1, 'track', 'keys', 3, 'at']],
      ] as const) {
        const result = reviewSource(doc)
        if (result.ok) assert.fail(code)
        assert.equal(result.error.code, code)
        assert.deepEqual(result.locations, tools.diagnostics(doc))
        assert.equal(result.locations[0].match, 'exact')
        assert.deepEqual(result.locations[0].source, path)
      }
    },
  )
}

const speed = (v: number) => quantity('m/s', v)
const rest = channel(
  'lift',
  track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(1), quantity('m', 0))),
)
const arm = channel(
  'arm',
  track('deg', keyframe(seconds(0), quantity('deg', 10)), keyframe(seconds(1), quantity('deg', 30))),
)
const idle = blendAt(speed(-2), clip(rest, arm))
const run = blendAt(speed(3), clip(arm, channel('lift', moving)))
const stops = blendTree('m/s', idle, run)
for (const format of ['json', 'yaml'] as const) {
  const file = (value: unknown) => ({
    name: 'Runner.blendTree.' + format,
    format,
    text: take(declarationWriter(format)(value)),
  })
  test(
    format +
      ' · a validation pass links clip contracts and the requested time produces a serializable driver profile',
    () => {
      const doc = file(stops)
      const checked = engine.validate(doc)
      if (!checked.ok) assert.fail(JSON.stringify(checked.error))
      assert.equal(checked.kind, 'blendTree')
      assert.deepEqual(checked.blendTree?.stops, [-2, 3])
      assert.equal(checked.blendTree?.preview, undefined)
      const inspected = reviewSource({ ...doc, through: 0.5000003 })
      if (!inspected.ok) assert.fail(JSON.stringify(inspected.error))
      assert.equal(inspected.time, 0.5)
      assert.deepEqual(inspected.blendTree?.preview, {
        unit: 'm/s',
        stops: [-2, 3],
        channels: [
          { id: 'lift', unit: 'm', values: [0, 4] },
          { id: 'arm', unit: 'deg', values: [20, 20] },
        ],
      })
      assert.deepEqual(JSON.parse(JSON.stringify(inspected)), inspected)
      assert.deepEqual(tools.diagnostics(doc), [])
      const values = take(tools.complete(doc, doc.text.indexOf('pingPong')))
        .map((s) => s.label)
        .sort()
      assert.deepEqual(values, ['loop', 'once', 'pingPong'])
      const at = doc.text.lastIndexOf('lift')
      assert.deepEqual(
        take(tools.complete(doc, at)).map((s) => s.label),
        ['lift'],
      )
      const targets = take(tools.definitions(doc, at + 2))
      assert.deepEqual(
        targets.map((t) => t.path),
        [['stops', 0, 'clip', 'channels', 0, 'id']],
      )
      assert.equal(targets[0].start <= doc.text.indexOf('lift'), true)
    },
  )
  test(format + ' · stop errors and omitted channel contracts retain their source paths', () => {
    for (const [doc, code, path] of [
      [file(blendTree('m/s', run, run)), 'animation.stopOrder', ['stops', 1, 'at']],
      [
        file(blendTree('m/s', idle, blendAt(speed(7), clip(rest)))),
        'animation.channelMissing',
        ['stops', 1, 'clip', 'channels'],
      ],
    ] as const) {
      const review = reviewSource(doc)
      if (review.ok) assert.fail(code)
      assert.equal(review.error.code, code)
      assert.deepEqual(review.locations, tools.diagnostics(doc))
      assert.deepEqual(review.locations[0].source, path)
      assert.equal(review.locations[0].match, 'exact')
    }
  })
}
test('A driver profile owns resolved values and can be transported without changing later evaluations', () => {
  const compiled = compileBlendTree(stops)
  const first = take(compiled.preview(0.123))
  assert.ok(Object.isFrozen(first.channels[1].values))
  const copy = JSON.parse(JSON.stringify(first))
  copy.channels[0].values[1] = 900
  assert.deepEqual(take(compiled.preview(0.123)), first)
  assert.equal(compiled.preview(Infinity).ok, false)
})

test('Interactive profiles match each exact pose under a fixed playhead across disconnected, negative and fractional stops', () => {
  const last = blendAt(speed(3.0001), clip(rest, arm))
  const compiled = compileBlendTree(blendTree(stops, last))
  for (const t of [-1, 0, 0.125, 0.5000004, 0.5000007, 1.25, 2, 200.125]) {
    const data = take(compiled.preview(t))
    for (const driver of [-3, -2, -0.75, 0, 0.25, 2.75, 3, 3.000003, 3.00005, 3.0001, 18]) {
      const pose = take(compiled.read(t, speed(driver)))
      assert.deepEqual(readProfile(data, driver), [pose.lift.value, pose.arm.value])
    }
  }
})
