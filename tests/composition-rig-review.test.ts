import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  clip,
  channel,
  keyframe,
  track,
  blendAt,
  blendTree,
  skeleton,
  joint,
  drive,
  slide,
  turn,
  offset,
  space,
  rig,
  compileRig,
  compileSkeleton,
} from '../packages/engine/src/animation'
import { seconds, type Result } from '../packages/engine/src/composition'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { quantity } from '../packages/engine/src/units'
import { reviewSource } from '../works/review'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const engine = reviewer(),
  tools = languageTools()
const skeletonAsset = skeleton(
  space('Walker', 'm'),
  joint('Knee', 'Hip', offset('m', 0, -0.4, 0), turn('x', drive('pitch', 'deg'))),
  joint('Toe', 'Ankle', offset('m', 0, -0.08, 0.2)),
  joint('Ankle', 'Knee', offset('m', 0, -0.3, 0)),
  joint('Hip', null, offset('m', 0, 0.78, 0), slide('y', drive('height', 'm'))),
  joint('Back', 'Hip', offset('m', 0, 0.3, -0.01)),
)
const rise = channel(
  'height',
  track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(1), quantity('m', 1))),
)
const pitch = (tilt: number) =>
  channel(
    'pitch',
    track('deg', keyframe(seconds(0), quantity('deg', 0)), keyframe(seconds(1), quantity('deg', tilt))),
  )
const speed = (n: number) => quantity('m/s', n)
const fixed = rig(skeletonAsset, clip(rise, pitch(10)))
const gait = rig(
  skeletonAsset,
  blendTree('m/s', blendAt(speed(2), clip(rise, pitch(10))), blendAt(speed(6), clip(pitch(50), rise))),
)
const plan = compileRig(gait)

for (const format of ['json', 'yaml'] as const) {
  const file = (data: unknown) => ({
    name: '보행.' + format,
    format,
    text: take(declarationWriter(format)(data)).replaceAll('\n', '\r\n'),
  })
  test(
    format +
      ' · validation returns links. Preview returns poses, the applied driver and accurate joint spans',
    () => {
      const base = file(skeletonAsset)
      const rest = reviewSource(base)
      if (!rest.ok) assert.fail(JSON.stringify(rest.error))
      assert.equal(rest.kind, 'skeleton')
      assert.deepEqual(rest.skeleton?.order, plan.order)
      assert.deepEqual(rest.posture?.pose, compileSkeleton(skeletonAsset).rest)
      assert.equal(rest.posture?.driver, undefined)
      assert.deepEqual(rest.posture?.sources[0].source, ['joints', 0, 'id'])
      const doc = file(gait)
      const check = engine.validate(doc)
      if (!check.ok) assert.fail(JSON.stringify(check.error))
      assert.equal(check.kind, 'rig')
      assert.deepEqual(check.rig?.bindings, plan.bindings)
      assert.equal(check.posture, undefined)
      assert.deepEqual(tools.diagnostics(doc), [])
      for (const request of [{}, { driver: speed(4) }, { driver: speed(9) }]) {
        const result = reviewSource({ ...doc, through: 0.2500002, ...request })
        if (!result.ok) assert.fail(JSON.stringify(result.error))
        assert.equal(result.kind, 'rig')
        assert.equal(result.time, 0.25)
        assert.deepEqual(result.posture?.driver, request.driver ?? speed(2))
        assert.deepEqual(result.posture?.pose, take(plan.read(0.25, request.driver ?? speed(2))))
        assert.equal(result.posture?.sources.length, 5)
        for (const [i, source] of result.posture!.sources.entries()) {
          assert.deepEqual(source.source, ['skeleton', 'joints', i, 'id'])
          assert.equal(source.file, doc.name)
          assert.equal(
            doc.text.slice(source.start.offset, source.end.offset).replaceAll('"', ''),
            skeletonAsset.joints[i].id,
          )
        }
        assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
      }
      const simple = reviewSource({ ...file(fixed), through: 0.25 })
      if (!simple.ok) assert.fail(JSON.stringify(simple.error))
      assert.deepEqual(simple.posture?.pose, take(compileRig(fixed).read(0.25)))
      assert.equal(simple.posture?.driver, undefined)
    },
  )
  test(
    format +
      ' · source navigation respects parent ancestry and channel units, including a reordered nested blend tree',
    () => {
      for (const data of [skeletonAsset, fixed, gait]) {
        const doc = file(data),
          prefix = data.kind === 'skeleton' ? [] : ['skeleton']
        const position = doc.text.indexOf('Hip')
        assert.deepEqual(
          take(tools.complete(doc, position))
            .map((x) => x.label)
            .sort(),
          ['Back', 'Hip'],
        )
        assert.deepEqual(
          take(tools.complete(doc, position + 1)).map((x) => x.label),
          ['Hip'],
        )
        const [hip] = take(tools.definitions(doc, position + 1))
        assert.deepEqual(hip.path, [...prefix, 'joints', 3, 'id'])
        assert.equal(doc.text.slice(hip.start, hip.end).replaceAll('"', ''), 'Hip')
        if (data.kind === 'skeleton') continue
        const driveAt = doc.text.indexOf('pitch') + 1
        assert.deepEqual(
          take(tools.complete(doc, driveAt - 1)).map((row) => row.label),
          ['pitch'],
        )
        const targets = take(tools.definitions(doc, driveAt))
        assert.deepEqual(
          targets.map((x) => x.path),
          data.motion.kind === 'clip'
            ? [['motion', 'channels', 1, 'id']]
            : [1, 0].map((row, i) => ['motion', 'stops', i, 'clip', 'channels', row, 'id']),
        )
        for (const target of targets)
          assert.equal(doc.text.slice(target.start, target.end).replaceAll('"', ''), 'pitch')
      }
      const doc = file(gait)
      const last = doc.text.lastIndexOf('pitch') + 2
      assert.deepEqual(
        take(tools.complete(doc, last)).map((row) => row.label),
        ['pitch'],
      )
      assert.deepEqual(
        take(tools.definitions(doc, last)).map((x) => x.path),
        [['motion', 'stops', 0, 'clip', 'channels', 1, 'id']],
      )
      const broken = { ...doc, text: doc.text.replace('Hip', 'Wrong') }
      const review = reviewSource(broken)
      if (review.ok) assert.fail('parent')
      assert.equal(review.error.code, 'animation.parent')
      assert.deepEqual(review.locations, tools.diagnostics(broken))
      const [where] = review.locations
      assert.equal(broken.text.slice(where.start.offset, where.end.offset).replaceAll('"', ''), 'Wrong')
      assert.deepEqual(
        take(tools.complete(broken, broken.text.indexOf('Wrong')))
          .map((x) => x.label)
          .sort(),
        ['Back', 'Hip'],
      )
    },
  )
  test(format + ' · preview controls cannot be silently ignored or use an unrelated unit', () => {
    for (const data of [skeletonAsset, fixed, gait]) {
      const review = reviewSource({ ...file(data), driver: quantity('m', 3) })
      if (review.ok) assert.fail('driver accepted')
      assert.equal(review.error.code, data === gait ? 'unit.mismatch' : 'review.driver')
      assert.equal(review.error.path[0], 'driver')
      assert.deepEqual(review.locations, [])
    }
  })
}

test('Exact source spans support successful declarations and reject unknown or unsafe paths without creating errors at the parent', () => {
  const text = '\uFEFF{\r\n"🌊": ["강", 3]}'
  const doc = declarationSource(text, 'json', 'river.json')
  const span = take(doc.span(['🌊', 0]))
  assert.equal(text.slice(span.start.offset, span.end.offset), '"강"')
  assert.equal(span.start.line, 2)
  assert.equal(span.file, 'river.json')
  assert.equal(doc.span(['🌊', 2]).ok, false)
  let touched = false
  const path = Object.defineProperty([0], 0, {
    get() {
      touched = true
      return '🌊'
    },
  })
  assert.equal(doc.span(path).ok, false)
  assert.equal(touched, false)
  assert.equal(declarationSource('[', 'json').span([]).ok, false)
})

test('A partially edited blend tree only offers drive names with a matching channel at every stop', () => {
  for (const format of ['json', 'yaml'] as const) {
    for (const edit of ['missing', 'mismatched', 'duplicate']) {
      const data = structuredClone(gait)
      const second = data.motion.stops[1].clip.channels
      if (edit === 'missing') second.shift()
      else if (edit === 'mismatched') Object.assign(second[0].track, { unit: 'rad' })
      else second.push(structuredClone(second[0]))
      const doc = { name: 'stride.rig.' + format, format, text: take(declarationWriter(format)(data)) }
      const driveAt = doc.text.indexOf('pitch')
      assert.deepEqual(take(tools.complete(doc, driveAt)), [], edit + ' ' + format)
      assert.deepEqual(
        take(tools.complete(doc, doc.text.indexOf('height'))).map((x) => x.label),
        ['height'],
      )
    }
  }
})
