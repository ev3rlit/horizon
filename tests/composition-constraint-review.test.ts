import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../packages/engine/src/authoring'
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
  footIK,
  blendAt,
  blendTree,
} from '../packages/engine/src/animation'
import { seconds, type Result } from '../packages/engine/src/composition'
import { axis, lattice, scalarField, surface } from '../packages/engine/src/field'
import { quantity } from '../packages/engine/src/units'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { reviewSource } from '../works/review'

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
  const rise = channel(
    'lift',
    track('m', keyframe(seconds(0), quantity('m', 0.09)), keyframe(seconds(1), quantity('m', 0.15))),
  )
  const turn = channel(
    'tilt',
    track('deg', keyframe(seconds(0), quantity('deg', 0)), keyframe(seconds(1), quantity('deg', 30))),
  )
  const pace = blendTree(
    'm/s',
    blendAt(quantity('m/s', 0), clip(source.motion, rise, turn)),
    blendAt(quantity('m/s', 1), clip(turn, rise, source.motion)),
  )
  const slope = surface(
    scalarField(lattice(body.space, axis(0, 4, 2), axis(-1, 1, 2)), 'm', [0, 1, 0, 1]),
    quantity('m', 0.1),
  )
  const onFloor = footIK(reach(chain, 'Handle', 'clamp'), slope, drive('lift', 'm'))
  const aligned = constrain(rig(body, pace), onFloor)
  test(
    format +
      ' · contact targets use the sample and link back to a selectable clearance instead of the guide height',
    () => {
      const doc = file(aligned)
      const result = reviewSource({ ...doc, through: 0.25 })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      const contact = result.posture!.constraints![0].contact!
      const { source: origin, ...sample } = contact
      const trace = value(compileRig(aligned).trace(0.25, quantity('m/s', 0)))
      assert.deepEqual(sample, trace.contacts![0])
      assert.deepEqual(sample.position, [1, 0.25, 0])
      assert.deepEqual(sample.goal, trace.pose.joints.Wrist.position)
      assert.notDeepEqual(sample.goal, trace.pose.joints.Handle.position)
      assert.deepEqual(origin.source, ['constraints', 0, 'projection', 'clearance'])
      assert.match(doc.text.slice(origin.start.offset, origin.end.offset), /lift/)
    },
  )
  test(
    format + ' · all clip stops must provide compatible lift channels in the skeleton length unit',
    () => {
      const doc = file(aligned)
      const at = doc.text.lastIndexOf('lift')
      assert.deepEqual(
        value(tools.complete(doc, at))
          .map((row) => row.label)
          .sort(),
        ['lift', 'travel'],
      )
      assert.deepEqual(
        value(tools.definitions(doc, at + 1)).map((x) => x.path),
        [0, 1].map((i) => ['motion', 'stops', i, 'clip', 'channels', 1, 'id']),
      )
      const invalid = file({
        ...aligned,
        constraints: [
          { ...onFloor, projection: { ...onFloor.projection, clearance: drive('tilt', 'deg') } },
        ],
      })
      assert.deepEqual(value(tools.definitions(invalid, invalid.text.lastIndexOf('tilt') + 1)), [])
    },
  )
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
