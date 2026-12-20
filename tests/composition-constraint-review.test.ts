import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../src/engine/authoring'
import {
  rig,
  skeleton,
  space,
  joint,
  offset,
  slide,
  drive,
  clip,
  channel,
  track,
  keyframe,
  reach,
  twoBone,
  constrain,
  compileRig,
} from '../src/engine/animation'
import { seconds, type Result } from '../src/engine/composition'
import { quantity } from '../src/engine/units'
import { languageTools } from '../src/engine/language'
import { reviewer } from '../src/engine/review'
import { reviewSource } from '../src/studio/source-review'

const value = <T>(r: Result<T>) => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const body = skeleton(
  space('Deck', 'm'),
  joint('Fingertip', 'Wrist', offset('m', 0.1, 0, 0)),
  joint('Sleeve', 'Shoulder', offset('m', 0, 0.1, 0)),
  joint('Wrist', 'Elbow', offset('m', 1, 0, 0)),
  joint('Elbow', 'Shoulder', offset('m', 1, 0, 0)),
  joint('Shoulder', 'Base'),
  joint('Base', null),
  joint('Handle', null, slide('x', drive('travel', 'm'))),
)
const source = rig(
  body,
  clip(
    channel(
      'travel',
      track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(1), quantity('m', 4))),
    ),
  ),
)
const chain = twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const grab = constrain(source, reach(chain, 'Handle', 'clamp'))
const tools = languageTools()
for (const format of ['json', 'yaml'] as const) {
  const file = (data: unknown) => ({
    name: '갑판.rig.' + format,
    format,
    text: value(declarationWriter(format)(data)).replaceAll('\n', '\r\n'),
  })
  test(
    format + ' · only a connected path and external targets are proposed while editing a constraint',
    () => {
      const doc = file(grab)
      const at = (name: string) => doc.text.lastIndexOf(name)
      const choices = (name: string) =>
        value(tools.complete(doc, at(name)))
          .map((x) => x.label)
          .sort()
      assert.deepEqual(choices('Shoulder'), ['Base', 'Elbow', 'Shoulder'])
      assert.deepEqual(choices('Elbow'), ['Elbow'])
      assert.deepEqual(choices('Wrist'), ['Wrist'])
      assert.deepEqual(choices('Handle'), ['Base', 'Handle'])
      for (const i of [4, 3, 2, 6]) {
        const name = body.joints[i].id
        const [target] = value(tools.definitions(doc, at(name) + 1))
        assert.deepEqual(target.path, ['skeleton', 'joints', i, 'id'])
        assert.equal(doc.text.slice(target.start, target.end).replaceAll('"', ''), name)
      }
      const incomplete = file({ ...grab, constraints: [reach(chain, 'Fingertip')] })
      assert.deepEqual(
        value(tools.complete(incomplete, incomplete.text.lastIndexOf('Fingertip')))
          .map((x) => x.label)
          .sort(),
        ['Base', 'Handle'],
      )
      const [diagnostic] = tools.diagnostics(incomplete)
      assert.equal(diagnostic.code, 'animation.constraintCycle')
      assert.deepEqual(diagnostic.source, ['constraints', 0, 'target'])
    },
  )
  test(
    format + ' · trace is opt-in and pins the exact source of each target even on a clamped frame',
    () => {
      const doc = file(grab)
      const engine = reviewer()
      assert.ok(engine.validate(doc).ok)
      const defaultPreview = engine.preview({ ...doc, through: 0.75 })
      if (!defaultPreview.ok) assert.fail(JSON.stringify(defaultPreview.error))
      assert.equal(Object.hasOwn(defaultPreview.posture!, 'constraints'), false)
      for (const through of [0.25, 0.75]) {
        const preview = reviewSource({ ...doc, through })
        if (!preview.ok || !preview.posture) assert.fail(JSON.stringify(preview))
        const traced = value(compileRig(grab).trace(through))
        assert.deepEqual(preview.posture.pose, traced.pose)
        const [item] = preview.posture.constraints!
        assert.equal(item.tip, 'Wrist')
        assert.equal(item.target, 'Handle')
        assert.deepEqual(item.after, [])
        assert.deepEqual(item.result, traced.constraints[0])
        assert.deepEqual(item.source.source, ['constraints', 0, 'target'])
        assert.equal(
          doc.text.slice(item.source.start.offset, item.source.end.offset).replaceAll('"', ''),
          'Handle',
        )
        assert.equal(item.source.file, doc.name)
        assert.deepEqual(JSON.parse(JSON.stringify(preview)), preview)
        assert.deepEqual(engine.preview({ ...doc, through, traceConstraints: true }), preview)
      }
      const strict = file(constrain(source, reach(chain, 'Handle')))
      assert.ok(engine.validate(strict).ok)
      const rejected = reviewSource({ ...strict, through: 0.75 })
      if (rejected.ok) assert.fail('out of reach')
      assert.equal(rejected.error.code, 'animation.unreachable')
      assert.deepEqual(rejected.error.path, ['constraints', 0, 'target'])
      assert.equal(rejected.locations[0].match, 'exact')
      assert.equal(rejected.locations[0].file, doc.name)
    },
  )
}
