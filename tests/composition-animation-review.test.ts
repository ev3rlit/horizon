import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../src/engine/authoring'
import {
  channel,
  clip,
  compileTrack,
  keyframe,
  track,
  loop,
  pingPong,
  smoothStep,
  hold,
} from '../src/engine/animation'
import { seconds, type Result } from '../src/engine/composition'
import { languageTools } from '../src/engine/language'
import { reviewer } from '../src/engine/review'
import { convert, quantity } from '../src/engine/units'
import { reviewSource } from '../src/studio/source-review'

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
